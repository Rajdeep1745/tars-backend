const { pool, transaction, isDatabaseConfigured } = require("../../shared/db");

async function authenticate(email, password) {
  if (!pool) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.display_name AS name, u.email, u.is_active, r.code AS role,
            area.name AS area
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       LEFT JOIN LATERAL (
         SELECT a.name FROM area_manager_assignments ama
         JOIN areas a ON a.id = ama.area_id AND a.is_active
         WHERE ama.manager_id = u.id AND ama.active_to IS NULL
         ORDER BY ama.active_from DESC LIMIT 1
       ) area ON true
      WHERE lower(u.email) = lower($1)
        AND u.is_active
        AND u.password_hash = crypt($2, u.password_hash)
      LIMIT 1`,
    [email, password],
  );
  const user = rows[0] ?? null;
  if (user?.role === "area_manager" && !user.area) return null;
  return user;
}

async function listManagers() {
  const { rows } = await pool.query(
    `SELECT u.id, u.display_name AS name, u.email, u.is_active AS "isActive", a.id AS "areaId", COALESCE(a.name, 'Unassigned') AS area
       FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id AND r.code='area_manager'
       LEFT JOIN LATERAL (SELECT areas.id, areas.name FROM area_manager_assignments ama JOIN areas ON areas.id=ama.area_id WHERE ama.manager_id=u.id AND ama.active_to IS NULL ORDER BY ama.active_from DESC LIMIT 1) a ON true
       ORDER BY u.created_at DESC`,
  );
  return rows;
}

async function listAreas() {
  const { rows } = await pool.query(
    'SELECT id, name, is_active AS "isActive" FROM areas ORDER BY name',
  );
  return rows;
}

async function findManagerScope(userId) {
  if (!pool) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.display_name AS name, u.email, u.is_active, r.code AS role, a.name AS area
       FROM users u JOIN user_roles ur ON ur.user_id=u.id
       JOIN roles r ON r.id=ur.role_id AND r.code='area_manager'
       JOIN area_manager_assignments ama ON ama.manager_id=u.id AND ama.active_to IS NULL
       JOIN areas a ON a.id=ama.area_id AND a.is_active
      WHERE u.id=$1 AND u.is_active
      ORDER BY ama.active_from DESC LIMIT 1`,
    [userId],
  );
  return rows[0] ?? null;
}

async function createManager({ name, email, password, areaId }, actorId) {
  return transaction(async (client) => {
    const area = await client.query(
      "SELECT id, name FROM areas WHERE id=$1 AND is_active FOR SHARE",
      [areaId],
    );
    if (!area.rowCount) return { error: "INVALID_ASSIGNMENT" };
    const role = await client.query(
      "SELECT id FROM roles WHERE code='area_manager' FOR SHARE",
    );
    if (!role.rowCount)
      throw new Error("The area_manager role has not been seeded.");
    const inserted = await client.query(
      `INSERT INTO users (email, password_hash, display_name)
       VALUES (lower($1), crypt($2, gen_salt('bf')), $3)
       RETURNING id, display_name AS name, email, is_active AS "isActive"`,
      [email, password, name],
    );
    const manager = inserted.rows[0];
    await client.query(
      "INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)",
      [manager.id, role.rows[0].id],
    );
    await client.query(
      "INSERT INTO area_manager_assignments (manager_id, area_id, active_from) VALUES ($1,$2,CURRENT_DATE)",
      [manager.id, areaId],
    );
    await client.query(
      "INSERT INTO audit_logs (actor_id, action, resource_type, resource_id, context) VALUES ($1,'AREA_MANAGER_CREATED','user',$2,$3)",
      [actorId, manager.id, JSON.stringify({ email: manager.email, areaId })],
    );
    return { ...manager, areaId, area: area.rows[0].name };
  });
}

module.exports = {
  isDatabaseConfigured,
  authenticate,
  findManagerScope,
  listManagers,
  listAreas,
  createManager,
};
