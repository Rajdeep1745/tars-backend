const { requireDatabase, transaction } = require("../../shared/db");

async function findScope(managerId, client = requireDatabase()) {
  const { rows } = await client.query(
    `SELECT u.id AS "managerId", u.display_name AS "managerName",
            a.id, a.name, assignment.active_from AS "activeFrom"
       FROM users u JOIN area_manager_assignments assignment ON assignment.manager_id=u.id AND assignment.active_from <= CURRENT_DATE
       JOIN areas a ON a.id=assignment.area_id AND a.is_active
      WHERE u.id=$1 AND u.role='area_manager' ORDER BY assignment.active_from DESC LIMIT 1`,
    [managerId],
  );
  return rows[0] ?? null;
}

async function listOfficers(managerId, query = "") {
  const { rows } = await requireDatabase().query(
    `SELECT u.id, u.display_name AS name, u.mobile, u.officer_enabled AS "enabled",
            a.id AS "areaId", a.name AS area, assignment.active_from AS "assignedAt",
            assignment.created_at AS "updatedAt"
       FROM users u JOIN officer_area_assignments assignment ON assignment.officer_id=u.id AND assignment.active_to IS NULL
       JOIN areas a ON a.id=assignment.area_id
       JOIN area_manager_assignments manager_assignment ON manager_assignment.area_id=a.id AND manager_assignment.manager_id=$1 AND manager_assignment.active_from <= CURRENT_DATE
      WHERE u.role='police_officer'
        AND ($2='' OR lower(u.display_name || ' ' || u.mobile) LIKE '%' || lower($2) || '%')
      ORDER BY u.display_name`,
    [managerId, query],
  );
  return rows;
}

async function listAssignableOfficers(managerId) {
  const scope = await findScope(managerId);
  if (!scope) return [];
  const { rows } = await requireDatabase().query(
    `SELECT u.id, u.display_name AS name, u.mobile
       FROM users u
       LEFT JOIN officer_area_assignments assignment
         ON assignment.officer_id=u.id AND assignment.active_to IS NULL
      WHERE u.role='police_officer'
        AND assignment.id IS NULL
      ORDER BY u.display_name`,
  );
  return rows;
}

async function createOfficer(input, managerId) {
  return transaction(async (client) => {
    const scope = await findScope(managerId, client);
    if (!scope) return null;
    const { rows } = await client.query(
      `INSERT INTO users (mobile,display_name,role) VALUES ($1,$2,'police_officer')
       RETURNING id,display_name AS name,mobile,officer_enabled AS "enabled"`,
      [input.mobile, input.name],
    );
    const officer = rows[0];
    const assignment = await client.query(
      `INSERT INTO officer_area_assignments (officer_id,area_id,manager_id,active_from)
       VALUES ($1,$2,$3,CURRENT_DATE) RETURNING active_from AS "assignedAt",created_at AS "updatedAt"`,
      [officer.id, scope.id, managerId],
    );
    await audit(
      client,
      managerId,
      "POLICE_OFFICER_CREATED",
      "user",
      officer.id,
      { areaId: scope.id },
    );
    return {
      ...officer,
      areaId: scope.id,
      area: scope.name,
      ...assignment.rows[0],
    };
  });
}

async function updateOfficer(id, input, managerId) {
  return transaction(async (client) => {
    const scoped = await client.query(
      `SELECT u.id FROM users u JOIN officer_area_assignments oa ON oa.officer_id=u.id AND oa.active_to IS NULL
       JOIN area_manager_assignments ma ON ma.area_id=oa.area_id AND ma.manager_id=$2 AND ma.active_from <= CURRENT_DATE
       WHERE u.id=$1 AND u.role='police_officer' FOR UPDATE OF u`,
      [id, managerId],
    );
    if (!scoped.rowCount) return null;
    await client.query(
      `UPDATE users SET display_name=$2,mobile=COALESCE($3,mobile),updated_at=now() WHERE id=$1`,
      [id, input.name, input.mobile ?? null],
    );
    await audit(client, managerId, "POLICE_OFFICER_UPDATED", "user", id, {});
    const officers = await listOfficersWithClient(client, managerId, id);
    return officers[0] ?? null;
  });
}

async function setOfficerEnabled(id, enabled, managerId) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE users u SET officer_enabled=$3,updated_at=now()
        FROM officer_area_assignments oa
        JOIN area_manager_assignments ma ON ma.area_id=oa.area_id
       WHERE u.id=$1 AND u.role='police_officer' AND oa.officer_id=u.id
         AND oa.active_to IS NULL AND ma.manager_id=$2
         AND ma.active_from <= CURRENT_DATE
       RETURNING u.id`,
      [id, managerId, enabled],
    );
    if (!rows.length) return null;
    await audit(
      client,
      managerId,
      enabled ? "POLICE_OFFICER_ACTIVATED" : "POLICE_OFFICER_DEACTIVATED",
      "user",
      id,
      {},
    );
    return (await listOfficersWithClient(client, managerId, id))[0] ?? null;
  });
}

async function removeOfficerAssignment(id, managerId) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `DELETE FROM officer_area_assignments oa USING area_manager_assignments ma, users u
       WHERE oa.officer_id=$1 AND oa.active_to IS NULL AND oa.area_id=ma.area_id
         AND u.id=oa.officer_id AND u.role='police_officer'
         AND ma.manager_id=$2 AND ma.active_from <= CURRENT_DATE
       RETURNING oa.id`,
      [id, managerId],
    );
    if (!rows.length) return false;
    await audit(client, managerId, "POLICE_OFFICER_UNASSIGNED", "user", id, {});
    return true;
  });
}

async function listAssignments(managerId) {
  const { rows } = await requireDatabase().query(
    `SELECT assignment.id, assignment.officer_id AS "officerId", assignment.area_id AS "areaId",
            assignment.manager_id AS "managerId", assignment.active_from AS "activeFrom",
            assignment.active_to AS "activeTo", assignment.active_to IS NULL AS active,
            assignment.created_at AS "createdAt",
            json_build_object('id',u.id,'name',u.display_name,'mobile',u.mobile,'areaId',a.id,'area',a.name) AS officer
       FROM officer_area_assignments assignment JOIN users u ON u.id=assignment.officer_id
       JOIN areas a ON a.id=assignment.area_id
       JOIN area_manager_assignments ma ON ma.area_id=a.id AND ma.manager_id=$1 AND ma.active_from <= CURRENT_DATE
      ORDER BY assignment.created_at DESC`,
    [managerId],
  );
  return rows;
}

async function assignOfficer(input, managerId) {
  return transaction(async (client) => {
    const scope = await findScope(managerId, client);
    if (!scope || scope.id !== input.areaId) return null;
    const officer = await client.query(
      `SELECT u.id FROM users u WHERE u.id=$1 AND u.role='police_officer' FOR UPDATE OF u`,
      [input.officerId],
    );
    if (!officer.rowCount) return null;
    // A manager may assign an unassigned officer, or update an assignment in
    // their own area. They must never take an officer from another area.
    const existingAssignment = await client.query(
      `SELECT area_id AS "areaId" FROM officer_area_assignments
        WHERE officer_id=$1 AND active_to IS NULL FOR UPDATE`,
      [input.officerId],
    );
    if (!canAssignOfficer(existingAssignment.rows[0]?.areaId, scope.id))
      return null;
    await client.query(
      "DELETE FROM officer_area_assignments WHERE officer_id=$1 AND area_id=$2",
      [input.officerId, scope.id],
    );
    const { rows } = await client.query(
      `INSERT INTO officer_area_assignments (officer_id,area_id,manager_id,active_from)
       VALUES ($1,$2,$3,CURRENT_DATE)
       RETURNING id,officer_id AS "officerId",area_id AS "areaId",manager_id AS "managerId",active_from AS "activeFrom",true AS active,created_at AS "createdAt"`,
      [input.officerId, input.areaId, managerId],
    );
    await audit(
      client,
      managerId,
      "POLICE_OFFICER_ASSIGNED",
      "officer_area_assignment",
      rows[0].id,
      input,
    );
    return rows[0];
  });
}

function canAssignOfficer(existingAreaId, managerAreaId) {
  return !existingAreaId || existingAreaId === managerAreaId;
}

async function reports(managerId, paymentStatus) {
  const pool = requireDatabase();
  const scope = await findScope(managerId, pool);
  if (!scope) return null;
  const [
    summaryResult,
    violationsResult,
    paymentsResult,
    officersResult,
    recordsResult,
  ] = await Promise.all([
    pool.query(
      `SELECT count(*)::int AS challans,
              COALESCE(sum(c.total_amount),0)::float8 AS "finesImposed",
              COALESCE((SELECT sum(p.amount) FROM payments p JOIN challans paid ON paid.id=p.challan_id WHERE paid.area_id=$1 AND p.status='successful' AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=paid.id AND ap.status='approved')),0)::float8 AS "finesCollected",
              COALESCE((SELECT count(*) FROM challan_violations cv JOIN challans violated ON violated.id=cv.challan_id WHERE violated.area_id=$1 AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=violated.id AND ap.status='approved')),0)::int AS "totalViolations",
              COALESCE((SELECT count(*) FROM payments p JOIN challans pending ON pending.id=p.challan_id WHERE pending.area_id=$1 AND p.status IN ('pending','awaiting_confirmation') AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=pending.id AND ap.status='approved')),0)::int AS "pendingPayments"
         FROM challans c
        WHERE c.area_id=$1 AND ($2::text IS NULL OR c.payment_status=$2)
          AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')`,
      [scope.id, paymentStatus || null],
    ),
    pool.query(
      `SELECT COALESCE(v.name,'Unclassified') AS label,count(*)::int AS value FROM challan_violations cv
       JOIN challans c ON c.id=cv.challan_id LEFT JOIN violation_types v ON v.id=cv.violation_type_id
       WHERE c.area_id=$1 AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')
       GROUP BY v.name ORDER BY value DESC`,
      [scope.id],
    ),
    pool.query(
      `SELECT status AS label,count(c.id)::int AS value FROM (VALUES ('paid'),('unpaid'),('awaiting_confirmation')) expected(status)
       LEFT JOIN challans c ON c.payment_status=expected.status AND c.area_id=$1
         AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')
       GROUP BY status ORDER BY status`,
      [scope.id],
    ),
    pool.query(
      `SELECT u.display_name AS label,count(c.id)::int AS value FROM challans c
       JOIN users u ON u.id=c.officer_id
       WHERE c.area_id=$1
         AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')
       GROUP BY u.id,u.display_name ORDER BY u.display_name`,
      [scope.id],
    ),
    pool.query(
      `SELECT c.id,c.challan_number AS number,c.issued_at AS "issuedAt",c.total_amount::text AS total,c.payment_status AS "paymentStatus"
       FROM challans c WHERE c.area_id=$1 AND ($2::text IS NULL OR c.payment_status=$2)
         AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')
       ORDER BY c.issued_at DESC`,
      [scope.id, paymentStatus || null],
    ),
  ]);
  const summary = summaryResult.rows[0];
  summary.outstanding = (summary.finesImposed - summary.finesCollected).toFixed(
    2,
  );
  summary.finesImposed = summary.finesImposed.toFixed(2);
  summary.finesCollected = summary.finesCollected.toFixed(2);
  return {
    area: { id: scope.id, name: scope.name },
    summary,
    violationRows: violationsResult.rows,
    paymentRows: paymentsResult.rows,
    officerRows: officersResult.rows,
    records: recordsResult.rows,
    generatedAt: new Date().toISOString(),
  };
}

async function overview(managerId) {
  const pool = requireDatabase();
  const scope = await findScope(managerId, pool);
  if (!scope) return null;
  const report = await reports(managerId);
  const [appeals, recent] = await Promise.all([
    pool.query(
      `SELECT count(*)::int AS count FROM appeals ap JOIN challans c ON c.id=ap.challan_id WHERE c.area_id=$1 AND ap.status IN ('submitted','under_review')`,
      [scope.id],
    ),
    pool.query(
      `SELECT type,label,at FROM (
         SELECT 'challan' AS type,c.challan_number || ' Issued' AS label,c.issued_at AS at FROM challans c WHERE c.area_id=$1
           AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')
         UNION ALL
         SELECT 'appeal',ap.appeal_reference || ' ' || CASE ap.status
           WHEN 'submitted' THEN 'Submitted'
           WHEN 'under_review' THEN 'Under Review'
           WHEN 'approved' THEN 'Approved'
           WHEN 'rejected' THEN 'Rejected'
           ELSE ap.status END,ap.submitted_at FROM appeals ap JOIN challans c ON c.id=ap.challan_id WHERE c.area_id=$1
       ) activity ORDER BY at DESC LIMIT 8`,
      [scope.id],
    ),
  ]);
  const officers = await listOfficers(managerId);
  return {
    manager: {
      name: scope.managerName,
      designation: "Area Manager",
      area: scope.name,
    },
    area: { id: scope.id, name: scope.name },
    metrics: [
      { label: "Challans issued", value: String(report.summary.challans) },
      {
        label: "Outstanding fines",
        value: `₹${Number(report.summary.outstanding).toFixed(2)}`,
      },
      {
        label: "Assigned officers",
        value: String(officers.length),
      },
      {
        label: "Appeals awaiting review",
        value: String(appeals.rows[0].count),
      },
    ],
    recentActivity: recent.rows,
  };
}

async function listOfficersWithClient(client, managerId, officerId) {
  const { rows } = await client.query(
    `SELECT u.id,u.display_name AS name,u.mobile,u.officer_enabled AS "enabled",a.id AS "areaId",a.name AS area,
            oa.active_from AS "assignedAt",oa.created_at AS "updatedAt"
       FROM users u JOIN officer_area_assignments oa ON oa.officer_id=u.id AND oa.active_to IS NULL
       JOIN areas a ON a.id=oa.area_id JOIN area_manager_assignments ma ON ma.area_id=a.id AND ma.manager_id=$1 AND ma.active_from <= CURRENT_DATE
      WHERE u.id=$2 AND u.role='police_officer'`,
    [managerId, officerId],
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
  findScope,
  listOfficers,
  listAssignableOfficers,
  createOfficer,
  updateOfficer,
  setOfficerEnabled,
  removeOfficerAssignment,
  listAssignments,
  assignOfficer,
  reports,
  overview,
  canAssignOfficer,
};
