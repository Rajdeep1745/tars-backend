const { requireDatabase, transaction } = require("../../shared/db");

async function overview() {
  await requireDatabase().query("SELECT apply_due_fine_changes()");
  const { rows } = await requireDatabase().query(
    `SELECT
       (SELECT count(*)::int FROM violation_types WHERE is_active AND fine_effective_from <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date) AS "activeViolationTypes",
       (SELECT count(*)::int FROM violation_types WHERE is_active AND fine_effective_from > (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date) AS "scheduledFines",
       (SELECT count(*)::int FROM area_manager_assignments) AS "assignedManagers",
       (SELECT count(*)::int FROM area_manager_assignments WHERE active_from > CURRENT_DATE) AS "scheduledManagers",
       (SELECT count(*)::int FROM violation_types WHERE NOT is_active) AS "deactivatedViolationTypes"`,
  );
  const values = rows[0];
  return {
    assignmentSummary: {
      assigned: String(values.assignedManagers ?? 0),
      scheduled: String(values.scheduledManagers ?? 0),
    },
    metrics: [
      {
        label: "Active violation types",
        value: String(values.activeViolationTypes),
        detail: "Available to officers",
      },
      {
        label: "Scheduled violation types",
        value: String(values.scheduledFines),
        detail: "Future effective dates",
      },
      {
        label: "Area managers",
        value: String(values.assignedManagers),
        detail: "Managers with an area assigned",
      },
      {
        label: "Deactivated violation types",
        value: String(values.deactivatedViolationTypes),
        detail: "Unavailable to officers",
      },
    ],
    recentAudit: await listAuditLogs(5),
  };
}

async function listViolationTypes() {
  await requireDatabase().query("SELECT apply_due_fine_changes()");
  const { rows } = await selectViolationTypes(requireDatabase());
  return rows;
}

function selectViolationTypes(client, id) {
  return client.query(
    `SELECT v.id, v.code, v.name, v.description,
            v.is_active AS "isActive", v.updated_at AS "updatedAt",
            v.fine_amount::float8 AS amount,
            to_char(v.fine_effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
            CASE WHEN v.fine_effective_from > (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date THEN 'scheduled' ELSE 'active' END AS "fineStatus",
            COALESCE((SELECT json_agg(json_build_object('id',s.id,'amount',s.amount::float8,
              'effectiveFrom',to_char(s.effective_from,'YYYY-MM-DD')) ORDER BY s.effective_from)
              FROM scheduled_fine_changes s WHERE s.violation_type_id=v.id),'[]'::json) AS "scheduledChanges"
       FROM violation_types v
      WHERE ($1::uuid IS NULL OR v.id = $1)
      ORDER BY v.name`,
    [id ?? null],
  );
}

async function createViolation(input, actorId) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO violation_types (code, name, description, fine_amount, fine_effective_from)
       VALUES (upper($1), $2, $3, $4, $5)
       RETURNING id, code, name, description, is_active AS "isActive", updated_at AS "updatedAt"`,
      [
        input.code,
        input.name,
        input.description ?? "",
        input.amount,
        input.effectiveFrom,
      ],
    );
    await audit(
      client,
      actorId,
      "VIOLATION_TYPE_CREATED",
      "violation_type",
      rows[0].id,
      {
        code: rows[0].code,
        amount: input.amount,
        effectiveFrom: input.effectiveFrom,
      },
    );
    const created = await selectViolationTypes(client, rows[0].id);
    return created.rows[0];
  });
}

async function updateViolation(id, input, actorId) {
  return transaction(async (client) => {
    await client.query("SELECT apply_due_fine_changes()");
    const existing = await client.query(
      "SELECT fine_amount::text AS amount,to_char(fine_effective_from,'YYYY-MM-DD') AS date FROM violation_types WHERE id=$1 FOR UPDATE",
      [id],
    );
    if (!existing.rowCount) return null;
    const previousRate = existing.rows[0];
    if (
      input.amount !== undefined &&
      (Number(previousRate.amount) !== input.amount ||
        previousRate.date !== input.effectiveFrom)
    ) {
      const date = await client.query(
        "SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date::text AS today",
      );
      if (input.effectiveFrom < date.rows[0].today) {
        const error = new Error(
          "Fine changes must take effect today or later.",
        );
        error.code = "INVALID_FINE_DATE";
        throw error;
      }
      if (input.effectiveFrom === date.rows[0].today) {
        await client.query(
          "UPDATE violation_types SET fine_amount=$2,fine_effective_from=$3 WHERE id=$1",
          [id, input.amount, input.effectiveFrom],
        );
      } else {
        await client.query(
          "INSERT INTO scheduled_fine_changes(violation_type_id,amount,effective_from,created_by) VALUES($1,$2,$3,$4)",
          [id, input.amount, input.effectiveFrom, actorId],
        );
      }
    }
    const { rows } = await client.query(
      `UPDATE violation_types SET
         code = COALESCE(upper($2), code), name = COALESCE($3, name),
         description = COALESCE($4, description),
         is_active = COALESCE($5, is_active), updated_at = now()
       WHERE id = $1
       RETURNING id, code, name, description, is_active AS "isActive", updated_at AS "updatedAt"`,
      [id, input.code, input.name, input.description, input.isActive],
    );
    if (!rows[0]) return null;
    await audit(
      client,
      actorId,
      "VIOLATION_TYPE_UPDATED",
      "violation_type",
      id,
      {
        previousRate,
        active: rows[0].isActive,
        amount: input.amount,
        effectiveFrom: input.effectiveFrom,
      },
    );
    const updated = await selectViolationTypes(client, id);
    return updated.rows[0];
  });
}

async function cancelScheduledFineChange(violationId, changeId, actorId) {
  return transaction(async (client) => {
    // Share the promotion lock so a due change cannot be cancelled after applying.
    await client.query("SELECT apply_due_fine_changes()");
    const { rows } = await client.query(
      `DELETE FROM scheduled_fine_changes WHERE id=$1 AND violation_type_id=$2
         AND effective_from > (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
       RETURNING id,amount::text,to_char(effective_from,'YYYY-MM-DD') AS "effectiveFrom"`,
      [changeId, violationId],
    );
    if (!rows[0]) return null;
    await audit(
      client,
      actorId,
      "SCHEDULED_FINE_CANCELLED",
      "violation_type",
      violationId,
      rows[0],
    );
    return rows[0];
  });
}

async function listAreas() {
  const { rows } = await requireDatabase().query(
    `SELECT a.id, a.name, a.address, a.is_active AS "isActive",
            (SELECT COALESCE(json_agg(json_build_object(
              'id', u.id, 'name', u.display_name,
              'status', CASE WHEN assignment.active_from > CURRENT_DATE THEN 'scheduled' ELSE 'active' END
            ) ORDER BY u.display_name), '[]'::json)
               FROM area_manager_assignments assignment
               JOIN users u ON u.id=assignment.manager_id
              WHERE assignment.area_id=a.id
            ) AS "assignedManagers"
       FROM areas a ORDER BY a.name`,
  );
  return rows;
}

async function createArea(input, actorId) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO areas (name,address,is_active) VALUES ($1,$2,$3)
       RETURNING id,name,address,is_active AS "isActive"`,
      [input.name, input.address, input.isActive],
    );
    await audit(client, actorId, "AREA_CREATED", "area", rows[0].id, input);
    return rows[0];
  });
}

async function updateArea(id, input, actorId) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE areas SET name=$2,address=$3,is_active=$4,updated_at=NOW()
       WHERE id=$1 RETURNING id,name,address,is_active AS "isActive"`,
      [id, input.name, input.address, input.isActive],
    );
    if (!rows[0]) return null;
    await audit(client, actorId, "AREA_UPDATED", "area", id, input);
    return rows[0];
  });
}

async function listManagers() {
  const { rows } = await requireDatabase().query(
    `SELECT u.id, u.display_name AS name, u.mobile,
            area.id AS "areaId", COALESCE(area.name, 'Unassigned') AS area,
            to_char(area.active_from, 'YYYY-MM-DD') AS "activeFrom",
            CASE WHEN area.id IS NULL THEN 'unassigned'
                 WHEN area.active_from > CURRENT_DATE THEN 'scheduled'
                 ELSE 'active' END AS status
       FROM users u
       LEFT JOIN LATERAL (
         SELECT a.id, a.name, assignment.active_from FROM area_manager_assignments assignment
         JOIN areas a ON a.id=assignment.area_id
         WHERE assignment.manager_id=u.id
         ORDER BY assignment.active_from DESC LIMIT 1
       ) area ON true
      WHERE u.role='area_manager'
      ORDER BY u.created_at DESC`,
  );
  return rows;
}

async function createManager(input, actorId) {
  return transaction(async (client) => {
    const area = await client.query(
      "SELECT id,name FROM areas WHERE id=$1 AND is_active FOR UPDATE",
      [input.areaId],
    );
    if (!area.rowCount) return { error: "INVALID_ASSIGNMENT" };
    const occupied = await client.query(
      `SELECT u.display_name AS name FROM area_manager_assignments assignment
       JOIN users u ON u.id=assignment.manager_id
       WHERE assignment.area_id=$1`,
      [input.areaId],
    );
    if (occupied.rowCount)
      return {
        error: "AREA_ALREADY_ASSIGNED",
        assignedTo: occupied.rows.map((manager) => manager.name),
      };
    const inserted = await client.query(
      `INSERT INTO users (mobile,display_name,role) VALUES ($1,$2,'area_manager')
       RETURNING id,display_name AS name,mobile`,
      [input.mobile, input.name],
    );
    const manager = inserted.rows[0];
    await client.query(
      "INSERT INTO area_manager_assignments (manager_id,area_id,active_from) VALUES ($1,$2,CURRENT_DATE)",
      [manager.id, input.areaId],
    );
    await audit(client, actorId, "AREA_MANAGER_CREATED", "user", manager.id, {
      mobile: manager.mobile,
      areaId: input.areaId,
    });
    return { ...manager, areaId: input.areaId, area: area.rows[0].name };
  });
}

async function assignManager(input, actorId) {
  return transaction(async (client) => {
    const area = await client.query(
      "SELECT id,name FROM areas WHERE id=$1 AND is_active FOR UPDATE",
      [input.areaId],
    );
    if (!area.rowCount) return { error: "INVALID_ASSIGNMENT" };
    const scoped = await client.query(
      `SELECT u.id, u.display_name AS name, u.mobile
       FROM users u WHERE u.id=$1 AND u.role='area_manager' FOR UPDATE OF u`,
      [input.managerId],
    );
    if (!scoped.rowCount) return { error: "INVALID_ASSIGNMENT" };
    const occupied = await client.query(
      `SELECT u.display_name AS name FROM area_manager_assignments assignment
       JOIN users u ON u.id=assignment.manager_id
       WHERE assignment.area_id=$1
         AND assignment.manager_id<>$2`,
      [input.areaId, input.managerId],
    );
    if (occupied.rowCount)
      return {
        error: "AREA_ALREADY_ASSIGNED",
        assignedTo: occupied.rows.map((manager) => manager.name),
      };
    await client.query(
      "DELETE FROM area_manager_assignments WHERE manager_id=$1",
      [input.managerId],
    );
    const { rows } = await client.query(
      `INSERT INTO area_manager_assignments (manager_id,area_id,active_from) VALUES ($1,$2,$3)
       RETURNING id, manager_id AS "managerId", area_id AS "areaId", active_from AS "activeFrom",
         CASE WHEN active_from > CURRENT_DATE THEN 'scheduled' ELSE 'active' END AS status`,
      [input.managerId, input.areaId, input.activeFrom],
    );
    await audit(
      client,
      actorId,
      "AREA_MANAGER_ASSIGNED",
      "area_manager_assignment",
      rows[0].id,
      input,
    );
    return {
      assignment: rows[0],
      manager: {
        ...scoped.rows[0],
        areaId: input.areaId,
        area: area.rows[0].name,
      },
    };
  });
}

async function removeManagerAssignment(managerId, actorId) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `DELETE FROM area_manager_assignments assignment
        USING users u
        WHERE assignment.manager_id=$1 AND u.id=assignment.manager_id
          AND u.role='area_manager'
        RETURNING assignment.id, assignment.area_id AS "areaId"`,
      [managerId],
    );
    if (!rows[0]) return null;
    await audit(
      client,
      actorId,
      "AREA_MANAGER_UNASSIGNED",
      "area_manager_assignment",
      rows[0].id,
      { managerId, areaId: rows[0].areaId },
    );
    return rows[0];
  });
}

async function removeManager(id, actorId) {
  return transaction(async (client) => {
    const scoped = await client.query(
      "SELECT id,display_name FROM users WHERE id=$1 AND role='area_manager' FOR UPDATE",
      [id],
    );
    if (!scoped.rowCount) return null;
    await client.query(
      `UPDATE audit_logs SET context=jsonb_set(context,'{actorName}',to_jsonb($2::text),true)
       WHERE actor_id=$1`,
      [id, scoped.rows[0].display_name],
    );
    await client.query(
      "DELETE FROM area_manager_assignments WHERE manager_id=$1",
      [id],
    );
    const { rows } = await client.query(
      "DELETE FROM users WHERE id=$1 RETURNING id",
      [id],
    );
    await audit(client, actorId, "AREA_MANAGER_REMOVED", "user", id, {
      name: scoped.rows[0].display_name,
    });
    return rows[0];
  });
}

async function listAuditLogs(limit = 100) {
  const { rows } = await requireDatabase().query(
    `SELECT logs.id, COALESCE(users.display_name, logs.context->>'actorName', 'System') AS actor, logs.action,
            logs.resource_type AS "resourceType", logs.resource_id AS "resourceId",
            logs.context, logs.created_at AS "createdAt"
       FROM audit_logs logs LEFT JOIN users ON users.id=logs.actor_id
      ORDER BY logs.created_at DESC LIMIT $1`,
    [limit],
  );
  return rows;
}

function audit(client, actorId, action, resourceType, resourceId, context) {
  return client.query(
    `INSERT INTO audit_logs (actor_id,action,resource_type,resource_id,context) VALUES ($1,$2,$3,$4,$5)`,
    [actorId, action, resourceType, resourceId, JSON.stringify(context)],
  );
}

module.exports = {
  overview,
  listViolationTypes,
  createViolation,
  updateViolation,
  cancelScheduledFineChange,
  listAreas,
  createArea,
  updateArea,
  listManagers,
  createManager,
  assignManager,
  removeManagerAssignment,
  removeManager,
  listAuditLogs,
};
