const { requireDatabase } = require("../../shared/db");

async function findByMobile(mobile) {
  const { rows } = await requireDatabase().query(
    `SELECT u.id, u.display_name AS name, u.mobile, u.role, area.name AS area
       FROM users u
       LEFT JOIN LATERAL (
         SELECT a.name FROM area_manager_assignments assignment
         JOIN areas a ON a.id=assignment.area_id AND a.is_active
         WHERE assignment.manager_id=u.id AND assignment.active_from <= CURRENT_DATE
         LIMIT 1
       ) area ON true
      WHERE u.mobile=$1 AND u.role<>'vehicle_owner'
      LIMIT 1`,
    [mobile],
  );
  const user = rows[0] ?? null;
  return user?.role === "area_manager" && !user.area ? null : user;
}

module.exports = { findByMobile };
