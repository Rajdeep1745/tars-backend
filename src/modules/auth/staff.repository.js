const { requireDatabase } = require("../../shared/db");

async function findByMobile(mobile) {
  const { rows } = await requireDatabase().query(
    `SELECT u.id, u.display_name AS name, u.mobile, u.role,
            COALESCE(area.name, officer_area.name) AS area
       FROM users u
       LEFT JOIN LATERAL (
         SELECT a.name FROM area_manager_assignments assignment
         JOIN areas a ON a.id=assignment.area_id AND a.is_active
         WHERE assignment.manager_id=u.id AND assignment.active_from <= CURRENT_DATE
         LIMIT 1
       ) area ON true
       LEFT JOIN LATERAL (
         SELECT a.name FROM officer_area_assignments assignment
         JOIN area_manager_assignments ma ON ma.manager_id=assignment.manager_id AND ma.active_from <= CURRENT_DATE
         JOIN areas a ON a.id=ma.area_id AND a.is_active
         WHERE assignment.officer_id=u.id AND assignment.active_from <= CURRENT_DATE
         LIMIT 1
       ) officer_area ON true
      WHERE u.mobile=$1 AND u.role<>'vehicle_owner'
        AND (u.role <> 'police_officer' OR u.officer_enabled)
      LIMIT 1`,
    [mobile],
  );
  const user = rows[0] ?? null;
  return ["area_manager", "police_officer"].includes(user?.role) && !user.area
    ? null
    : user;
}

module.exports = { findByMobile };
