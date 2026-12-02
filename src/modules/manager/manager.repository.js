const { requireDatabase, transaction } = require("../../shared/db");

async function findScope(managerId, client = requireDatabase()) {
  const { rows } = await client.query(
    `SELECT u.id AS "managerId", u.display_name AS "managerName",
            a.id, a.name, assignment.active_from::text AS "activeFrom"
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
            a.id AS "areaId", a.name AS area, assignment.active_from::text AS "assignedAt",
            assignment.active_from <= CURRENT_DATE AS "assignmentActive",
            assignment.created_at AS "updatedAt"
       FROM users u JOIN officer_area_assignments assignment ON assignment.officer_id=u.id
       JOIN area_manager_assignments manager_assignment ON manager_assignment.manager_id=assignment.manager_id AND manager_assignment.manager_id=$1 AND manager_assignment.active_from <= CURRENT_DATE
       JOIN areas a ON a.id=manager_assignment.area_id AND a.is_active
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
         ON assignment.officer_id=u.id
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
      `INSERT INTO officer_area_assignments (officer_id,manager_id,active_from)
       VALUES ($1,$2,$3) RETURNING active_from::text AS "assignedAt",active_from <= CURRENT_DATE AS "assignmentActive",created_at AS "updatedAt"`,
      [officer.id, managerId, input.activeFrom],
    );
    await audit(
      client,
      managerId,
      "POLICE_OFFICER_CREATED",
      "user",
      officer.id,
      { areaId: scope.id, activeFrom: input.activeFrom },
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
      `SELECT u.id,oa.id AS "assignmentId",oa.active_from::text AS "activeFrom"
       FROM users u JOIN officer_area_assignments oa ON oa.officer_id=u.id AND oa.manager_id=$2
       JOIN area_manager_assignments ma ON ma.manager_id=oa.manager_id AND ma.active_from <= CURRENT_DATE
       JOIN areas a ON a.id=ma.area_id AND a.is_active
       WHERE u.id=$1 AND u.role='police_officer' FOR UPDATE OF u,oa`,
      [id, managerId],
    );
    if (!scoped.rowCount) return null;
    await client.query(
      `UPDATE users SET display_name=$2,mobile=COALESCE($3,mobile),
       officer_enabled=CASE WHEN $4::date > CURRENT_DATE THEN TRUE ELSE officer_enabled END,
       updated_at=now() WHERE id=$1`,
      [
        id,
        input.name,
        input.mobile ?? null,
        input.activeFrom ?? scoped.rows[0].activeFrom,
      ],
    );
    if (input.activeFrom) {
      await client.query(
        `UPDATE officer_area_assignments SET active_from=$2 WHERE id=$1`,
        [scoped.rows[0].assignmentId, input.activeFrom],
      );
    }
    await audit(client, managerId, "POLICE_OFFICER_UPDATED", "user", id, {
      activeFrom: input.activeFrom ?? scoped.rows[0].activeFrom,
    });
    const officers = await listOfficersWithClient(client, managerId, id);
    return officers[0] ?? null;
  });
}

async function setOfficerEnabled(id, enabled, managerId) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE users u SET officer_enabled=$3,updated_at=now()
        FROM officer_area_assignments oa
        JOIN area_manager_assignments ma ON ma.manager_id=oa.manager_id
        JOIN areas a ON a.id=ma.area_id AND a.is_active
       WHERE u.id=$1 AND u.role='police_officer' AND oa.officer_id=u.id
         AND oa.manager_id=$2 AND oa.active_from <= CURRENT_DATE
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
       WHERE oa.officer_id=$1 AND oa.manager_id=ma.manager_id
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
    `SELECT assignment.id, assignment.officer_id AS "officerId", a.id AS "areaId",
            assignment.manager_id AS "managerId", assignment.active_from::text AS "activeFrom",
            assignment.active_from <= CURRENT_DATE AS active,
            assignment.created_at AS "createdAt",
            json_build_object('id',u.id,'name',u.display_name,'mobile',u.mobile,'areaId',a.id,'area',a.name) AS officer
       FROM officer_area_assignments assignment JOIN users u ON u.id=assignment.officer_id
       JOIN area_manager_assignments ma ON ma.manager_id=assignment.manager_id AND ma.manager_id=$1 AND ma.active_from <= CURRENT_DATE
       JOIN areas a ON a.id=ma.area_id AND a.is_active
      ORDER BY assignment.created_at DESC`,
    [managerId],
  );
  return rows;
}

async function assignOfficer(input, managerId) {
  return transaction(async (client) => {
    const scope = await findScope(managerId, client);
    if (!scope || (input.areaId && scope.id !== input.areaId)) return null;
    const officer = await client.query(
      `SELECT u.id FROM users u WHERE u.id=$1 AND u.role='police_officer' FOR UPDATE OF u`,
      [input.officerId],
    );
    if (!officer.rowCount) return null;
    const existingAssignment = await client.query(
      `SELECT manager_id AS "managerId" FROM officer_area_assignments
        WHERE officer_id=$1 FOR UPDATE`,
      [input.officerId],
    );
    if (!canAssignOfficer(existingAssignment.rows[0]?.managerId, managerId))
      return null;
    const { rows } = await client.query(
      `INSERT INTO officer_area_assignments (officer_id,manager_id,active_from)
       VALUES ($1,$2,$3)
       ON CONFLICT (officer_id) DO UPDATE SET active_from=EXCLUDED.active_from
       RETURNING id,officer_id AS "officerId",manager_id AS "managerId",active_from::text AS "activeFrom",active_from <= CURRENT_DATE AS active,created_at AS "createdAt"`,
      [input.officerId, managerId, input.activeFrom],
    );
    if (!rows[0].active) {
      await client.query(
        `UPDATE users SET officer_enabled=TRUE,updated_at=now() WHERE id=$1`,
        [input.officerId],
      );
    }
    await audit(
      client,
      managerId,
      "POLICE_OFFICER_ASSIGNED",
      "officer_area_assignment",
      rows[0].id,
      input,
    );
    return { ...rows[0], areaId: scope.id };
  });
}

function canAssignOfficer(existingManagerId, managerId) {
  return !existingManagerId || existingManagerId === managerId;
}

async function updateAssignmentDate(officerId, activeFrom, managerId) {
  return transaction(async (client) => {
    const scope = await findScope(managerId, client);
    if (!scope) return null;
    const { rows } = await client.query(
      `UPDATE officer_area_assignments SET active_from=$3
       WHERE officer_id=$1 AND manager_id=$2
       RETURNING id,officer_id AS "officerId",manager_id AS "managerId",
                 active_from::text AS "activeFrom",active_from <= CURRENT_DATE AS active`,
      [officerId, managerId, activeFrom],
    );
    if (!rows.length) return null;
    if (!rows[0].active) {
      await client.query(
        `UPDATE users SET officer_enabled=TRUE,updated_at=now() WHERE id=$1`,
        [officerId],
      );
    }
    await audit(
      client,
      managerId,
      "POLICE_OFFICER_ASSIGNMENT_UPDATED",
      "officer_area_assignment",
      rows[0].id,
      { activeFrom },
    );
    return { ...rows[0], areaId: scope.id };
  });
}

async function listChallans(managerId, filters) {
  const pool = requireDatabase();
  const scope = await findScope(managerId, pool);
  if (!scope) return null;

  const pageSize = 25;
  const values = [
    scope.id,
    filters.q ?? "",
    filters.officerId ?? null,
    filters.paymentStatus ?? null,
    filters.from ?? null,
    filters.to ?? null,
  ];
  const where = `c.area_id=$1
    AND ($2='' OR c.challan_number ILIKE '%' || $2 || '%'
      OR v.registration_number ILIKE '%' || $2 || '%'
      OR COALESCE(u.display_name,'') ILIKE '%' || $2 || '%'
      OR c.location ILIKE '%' || $2 || '%')
    AND ($3::uuid IS NULL OR c.officer_id=$3)
    AND ($4::text IS NULL OR c.payment_status=$4)
    AND ($5::date IS NULL OR c.issued_at >= $5::date)
    AND ($6::date IS NULL OR c.issued_at < $6::date + INTERVAL '1 day')`;
  const from = `FROM challans c JOIN vehicles v ON v.id=c.vehicle_id
    LEFT JOIN users u ON u.id=c.officer_id`;

  const [countResult, itemsResult, officersResult] = await Promise.all([
    pool.query(`SELECT count(*)::int AS total ${from} WHERE ${where}`, values),
    pool.query(
      `SELECT c.id,c.challan_number AS number,c.issued_at AS "issuedAt",
              c.location,c.total_amount::text AS total,c.payment_status AS "paymentStatus",
              v.registration_number AS registration,u.display_name AS "officerName",
              c.officer_id AS "officerId",ap.status AS "appealStatus",
              COALESCE(violation.names,'[]'::json) AS violations
         ${from}
         LEFT JOIN LATERAL (
           SELECT status FROM appeals WHERE challan_id=c.id ORDER BY submitted_at DESC LIMIT 1
         ) ap ON true
         LEFT JOIN LATERAL (
           SELECT json_agg(vt.name ORDER BY vt.name) AS names
             FROM challan_violations cv JOIN violation_types vt ON vt.id=cv.violation_type_id
            WHERE cv.challan_id=c.id
         ) violation ON true
        WHERE ${where}
        ORDER BY c.issued_at DESC,c.id DESC LIMIT $7 OFFSET $8`,
      [...values, pageSize, (filters.page - 1) * pageSize],
    ),
    pool.query(
      `SELECT DISTINCT u.id,u.display_name AS name FROM challans c
       JOIN users u ON u.id=c.officer_id WHERE c.area_id=$1 ORDER BY name`,
      [scope.id],
    ),
  ]);

  return {
    area: { id: scope.id, name: scope.name },
    items: itemsResult.rows,
    officers: officersResult.rows,
    total: countResult.rows[0].total,
    page: filters.page,
    pageSize,
  };
}

async function listAreaActivity(managerId, page = 1) {
  const pool = requireDatabase();
  const scope = await findScope(managerId, pool);
  if (!scope) return null;

  const pageSize = 25;
  const events = `
    SELECT c.id,'challan' AS type,c.challan_number AS reference,
           'Issued by ' || COALESCE(u.display_name,'Unknown officer') AS description,
           c.issued_at AS "occurredAt"
      FROM challans c LEFT JOIN users u ON u.id=c.officer_id WHERE c.area_id=$1
    UNION ALL
    SELECT p.id,'payment',c.challan_number,
           'Payment ' || CASE p.status
             WHEN 'successful' THEN 'Successful' WHEN 'pending' THEN 'Pending'
             WHEN 'failed' THEN 'Failed' WHEN 'awaiting_confirmation' THEN 'Awaiting Confirmation'
             ELSE p.status END || ' · ₹' || p.amount::text,
           p.updated_at
      FROM payments p JOIN challans c ON c.id=p.challan_id WHERE c.area_id=$1
    UNION ALL
    SELECT h.id,'appeal',ap.appeal_reference,
           CASE h.status WHEN 'submitted' THEN 'Submitted'
             WHEN 'under_review' THEN 'Under Review' WHEN 'approved' THEN 'Approved'
             WHEN 'rejected' THEN 'Rejected' ELSE h.status END
           || COALESCE(' · ' || NULLIF(h.note,''),''),h.created_at
      FROM appeal_status_history h JOIN appeals ap ON ap.id=h.appeal_id
      JOIN challans c ON c.id=ap.challan_id WHERE c.area_id=$1`;
  const [countResult, itemsResult] = await Promise.all([
    pool.query(`SELECT count(*)::int AS total FROM (${events}) activity`, [
      scope.id,
    ]),
    pool.query(
      `SELECT * FROM (${events}) activity ORDER BY "occurredAt" DESC,id DESC LIMIT $2 OFFSET $3`,
      [scope.id, pageSize, (page - 1) * pageSize],
    ),
  ]);
  return {
    area: { id: scope.id, name: scope.name },
    items: itemsResult.rows,
    total: countResult.rows[0].total,
    page,
    pageSize,
  };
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
         SELECT 'appeal',ap.appeal_reference || ' ' || CASE h.status
           WHEN 'submitted' THEN 'Submitted'
           WHEN 'under_review' THEN 'Under Review'
           WHEN 'approved' THEN 'Approved'
           WHEN 'rejected' THEN 'Rejected'
           ELSE h.status END,h.created_at FROM appeal_status_history h
           JOIN appeals ap ON ap.id=h.appeal_id
           JOIN challans c ON c.id=ap.challan_id WHERE c.area_id=$1
       ) activity ORDER BY at DESC LIMIT 5`,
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
            oa.active_from::text AS "assignedAt",oa.active_from <= CURRENT_DATE AS "assignmentActive",
            oa.created_at AS "updatedAt"
       FROM users u JOIN officer_area_assignments oa ON oa.officer_id=u.id AND oa.manager_id=$1
       JOIN area_manager_assignments ma ON ma.manager_id=oa.manager_id AND ma.active_from <= CURRENT_DATE
       JOIN areas a ON a.id=ma.area_id AND a.is_active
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
  updateAssignmentDate,
  reports,
  overview,
  canAssignOfficer,
  listChallans,
  listAreaActivity,
};
