const { requireDatabase, transaction } = require("../../shared/db");

async function overview() {
  const { rows } = await requireDatabase().query(
    `SELECT
       (SELECT count(*)::int FROM violation_types WHERE is_active) AS "activeViolationTypes",
       (SELECT count(*)::int FROM fine_rules) AS "fineRules",
       (SELECT count(*)::int FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE r.code='area_manager' AND u.is_active) AS "areaManagers",
       (SELECT count(*)::int FROM audit_logs) AS "auditEvents"`,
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
        label: "Fine rules",
        value: String(values.fineRules),
        detail: "Effective-dated rules",
      },
      {
        label: "Area managers",
        value: String(values.areaManagers),
        detail: "Provisioned accounts",
      },
      {
        label: "Audit events",
        value: String(values.auditEvents),
        detail: "Traceable changes",
      },
    ],
    recentAudit: await listAuditLogs(5),
  };
}

async function listViolationTypes() {
  const { rows } = await requireDatabase().query(
    `SELECT id, code, name, category, description, is_active AS "isActive", updated_at AS "updatedAt"
       FROM violation_types ORDER BY name`,
  );
  return rows;
}

async function createViolation(input, actorId) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO violation_types (code, name, category, description)
       VALUES (upper($1), $2, $3, $4)
       RETURNING id, code, name, category, description, is_active AS "isActive", updated_at AS "updatedAt"`,
      [input.code, input.name, input.category, input.description],
    );
    await audit(
      client,
      actorId,
      "VIOLATION_TYPE_CREATED",
      "violation_type",
      rows[0].id,
      { code: rows[0].code },
    );
    return rows[0];
  });
}

async function updateViolation(id, input, actorId) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE violation_types SET
         code = COALESCE(upper($2), code), name = COALESCE($3, name),
         category = COALESCE($4, category), description = COALESCE($5, description),
         is_active = COALESCE($6, is_active), updated_at = now()
       WHERE id = $1
       RETURNING id, code, name, category, description, is_active AS "isActive", updated_at AS "updatedAt"`,
      [
        id,
        input.code,
        input.name,
        input.category,
        input.description,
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
      { active: rows[0].isActive },
    );
    return rows[0];
  });
}

async function listFineRules() {
  const { rows } = await requireDatabase().query(
    `SELECT f.id, f.violation_type_id AS "violationTypeId", v.name AS violation,
            f.amount::float8 AS amount, f.effective_from AS "effectiveFrom",
            CASE WHEN f.is_active THEN 'active' ELSE 'inactive' END AS status
       FROM fine_rules f JOIN violation_types v ON v.id=f.violation_type_id
      ORDER BY f.effective_from DESC, v.name`,
  );
  return rows;
}

async function createFineRule(input, actorId) {
  return transaction(async (client) => {
    const valid = await client.query(
      "SELECT id FROM violation_types WHERE id=$1 AND is_active FOR SHARE",
      [input.violationTypeId],
    );
    if (!valid.rowCount) return { error: "INVALID_VIOLATION_TYPE" };
    const { rows } = await client.query(
      `INSERT INTO fine_rules (violation_type_id, amount, effective_from)
       VALUES ($1,$2,$3)
       RETURNING id, violation_type_id AS "violationTypeId", amount::float8 AS amount,
                 effective_from AS "effectiveFrom", 'active' AS status`,
      [input.violationTypeId, input.amount, input.effectiveFrom],
    );
    await audit(
      client,
      actorId,
      "FINE_RULE_CREATED",
      "fine_rule",
      rows[0].id,
      input,
    );
    return rows[0];
  });
}

async function updateFineRule(id, input, actorId) {
  return transaction(async (client) => {
    if (input.violationTypeId) {
      const valid = await client.query(
        "SELECT id FROM violation_types WHERE id=$1 AND is_active FOR SHARE",
        [input.violationTypeId],
      );
      if (!valid.rowCount) return { error: "INVALID_VIOLATION_TYPE" };
    }
    const { rows } = await client.query(
      `UPDATE fine_rules SET violation_type_id=COALESCE($2,violation_type_id),
         amount=COALESCE($3,amount), effective_from=COALESCE($4,effective_from),
         is_active=COALESCE($5,is_active)
       WHERE id=$1
       RETURNING id, violation_type_id AS "violationTypeId", amount::float8 AS amount,
                 effective_from AS "effectiveFrom", CASE WHEN is_active THEN 'active' ELSE 'inactive' END AS status`,
      [
        id,
        input.violationTypeId,
        input.amount,
        input.effectiveFrom,
        input.status === undefined ? undefined : input.status === "active",
      ],
    );
    if (!rows[0]) return null;
    await audit(
      client,
      actorId,
      input.status === "inactive"
        ? "FINE_RULE_DEACTIVATED"
        : "FINE_RULE_UPDATED",
      "fine_rule",
      id,
      input,
    );
    return rows[0];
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
  listFineRules,
  createFineRule,
  updateFineRule,
  listAreas,
  listManagers,
  createManager,
  assignManager,
  deactivateManager,
  listAuditLogs,
};
