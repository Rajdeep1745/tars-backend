const { requireDatabase, transaction } = require("../../shared/db");

async function overview() {
  const { rows } = await requireDatabase().query(
    `SELECT
       (SELECT count(*)::int FROM violation_types WHERE is_active AND fine_effective_from <= CURRENT_DATE) AS "activeViolationTypes",
       (SELECT count(*)::int FROM violation_types WHERE is_active AND fine_effective_from > CURRENT_DATE) AS "scheduledFines",
       (SELECT count(*)::int FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE r.code='area_manager' AND u.is_active) AS "areaManagers",
       (SELECT count(*)::int FROM violation_types WHERE NOT is_active) AS "deactivatedViolationTypes"`,
  );
  const values = rows[0];
  return {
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
        value: String(values.areaManagers),
        detail: "Provisioned accounts",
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
  const { rows } = await selectViolationTypes(requireDatabase());
  return rows;
}

function selectViolationTypes(client, id) {
  return client.query(
    `SELECT v.id, v.code, v.name, v.description,
            v.is_active AS "isActive", v.updated_at AS "updatedAt",
            v.fine_amount::float8 AS amount,
            to_char(v.fine_effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
            CASE WHEN v.fine_effective_from > CURRENT_DATE THEN 'scheduled' ELSE 'active' END AS "fineStatus"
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
    const { rows } = await client.query(
      `UPDATE violation_types SET
         code = COALESCE(upper($2), code), name = COALESCE($3, name),
         description = COALESCE($4, description),
         fine_amount = COALESCE($5, fine_amount),
         fine_effective_from = COALESCE($6, fine_effective_from),
         is_active = COALESCE($7, is_active), updated_at = now()
       WHERE id = $1
       RETURNING id, code, name, description, is_active AS "isActive", updated_at AS "updatedAt"`,
      [
        id,
        input.code,
        input.name,
        input.description,
        input.amount,
        input.effectiveFrom,
        input.isActive,
      ],
    );
    if (!rows[0]) return null;
    await audit(
      client,
      actorId,
      "VIOLATION_TYPE_UPDATED",
      "violation_type",
      id,
      {
        active: rows[0].isActive,
        amount: input.amount,
        effectiveFrom: input.effectiveFrom,
      },
    );
    const updated = await selectViolationTypes(client, id);
    return updated.rows[0];
  });
}

async function listAreas() {
  const { rows } = await requireDatabase().query(
    `SELECT id, name, is_active AS "isActive" FROM areas ORDER BY name`,
  );
  return rows;
}

async function listManagers() {
  const { rows } = await requireDatabase().query(
    `SELECT u.id, u.display_name AS name, u.email, u.is_active AS "isActive",
            area.id AS "areaId", COALESCE(area.name, 'Unassigned') AS area
       FROM users u JOIN user_roles ur ON ur.user_id=u.id
       JOIN roles r ON r.id=ur.role_id AND r.code='area_manager'
       LEFT JOIN LATERAL (
         SELECT a.id, a.name FROM area_manager_assignments assignment
         JOIN areas a ON a.id=assignment.area_id
         WHERE assignment.manager_id=u.id AND assignment.active_to IS NULL
         ORDER BY assignment.active_from DESC LIMIT 1
       ) area ON true ORDER BY u.created_at DESC`,
  );
  return rows;
}

async function createManager(input, actorId) {
  return transaction(async (client) => {
    const area = await client.query(
      "SELECT id,name FROM areas WHERE id=$1 AND is_active FOR SHARE",
      [input.areaId],
    );
    if (!area.rowCount) return { error: "INVALID_ASSIGNMENT" };
    const role = await client.query(
      "SELECT id FROM roles WHERE code='area_manager' FOR SHARE",
    );
    if (!role.rowCount)
      throw new Error("The area_manager role has not been seeded.");
    const inserted = await client.query(
      `INSERT INTO users (email,password_hash,display_name) VALUES (lower($1),crypt($2,gen_salt('bf')),$3)
       RETURNING id,display_name AS name,email,is_active AS "isActive"`,
      [input.email, input.password, input.name],
    );
    const manager = inserted.rows[0];
    await client.query(
      "INSERT INTO user_roles (user_id,role_id) VALUES ($1,$2)",
      [manager.id, role.rows[0].id],
    );
    await client.query(
      "INSERT INTO area_manager_assignments (manager_id,area_id,active_from) VALUES ($1,$2,CURRENT_DATE)",
      [manager.id, input.areaId],
    );
    await audit(client, actorId, "AREA_MANAGER_CREATED", "user", manager.id, {
      email: manager.email,
      areaId: input.areaId,
    });
    return { ...manager, areaId: input.areaId, area: area.rows[0].name };
  });
}

async function assignManager(input, actorId) {
  return transaction(async (client) => {
    const scoped = await client.query(
      `SELECT u.id, u.display_name AS name, u.email, u.is_active AS "isActive", a.name AS area
       FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id AND r.code='area_manager'
       CROSS JOIN areas a WHERE u.id=$1 AND a.id=$2 AND a.is_active FOR UPDATE OF u`,
      [input.managerId, input.areaId],
    );
    if (!scoped.rowCount) return null;
    await client.query(
      "UPDATE area_manager_assignments SET active_to=$2::date - 1 WHERE manager_id=$1 AND active_to IS NULL",
      [input.managerId, input.activeFrom],
    );
    const { rows } = await client.query(
      `INSERT INTO area_manager_assignments (manager_id,area_id,active_from) VALUES ($1,$2,$3)
       RETURNING id, manager_id AS "managerId", area_id AS "areaId", active_from AS "activeFrom", true AS active`,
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
      manager: { ...scoped.rows[0], areaId: input.areaId },
    };
  });
}

async function deactivateManager(id, actorId) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE users u SET is_active=false, updated_at=now()
       FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.code='area_manager'
       WHERE u.id=$1 AND ur.user_id=u.id RETURNING u.id,u.email`,
      [id],
    );
    if (!rows[0]) return null;
    await client.query(
      "UPDATE area_manager_assignments SET active_to=CURRENT_DATE WHERE manager_id=$1 AND active_to IS NULL",
      [id],
    );
    await audit(client, actorId, "AREA_MANAGER_DEACTIVATED", "user", id, {
      email: rows[0].email,
    });
    return rows[0];
  });
}

async function listAuditLogs(limit = 100) {
  const { rows } = await requireDatabase().query(
    `SELECT logs.id, COALESCE(users.display_name, 'System') AS actor, logs.action,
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
  listAreas,
  listManagers,
  createManager,
  assignManager,
  deactivateManager,
  listAuditLogs,
};
