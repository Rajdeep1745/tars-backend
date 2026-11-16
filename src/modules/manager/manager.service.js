const crypto = require("crypto");
const { staffUsers, hashPassword } = require("../auth/auth.service");
const admin = require("../administration/administration.service");
const ownerService = require("../owner/owner.service");

const officerAssignments = [
  {
    id: "officer-assign-001",
    officerId: "usr-officer-001",
    areaId: "area-001",
    managerId: "usr-manager-001",
    activeFrom: "2026-01-01",
    active: true,
    createdAt: "2026-01-01T08:00:00.000Z",
  },
];
function id(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}
function scope(managerId) {
  return admin.activeAreaForManager(managerId);
}
function officers(areaId) {
  return staffUsers.filter(
    (user) =>
      user.role === "police_officer" &&
      officerAssignments.some(
        (assignment) =>
          assignment.officerId === user.id &&
          assignment.areaId === areaId &&
          assignment.active,
      ),
  );
}
function officerView(user, areaId) {
  const assignment = officerAssignments.find(
    (item) => item.officerId === user.id && item.active,
  );
  const area = admin.areas.find(
    (item) => item.id === (assignment?.areaId ?? areaId),
  );
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isActive: user.isActive !== false,
    areaId: area?.id,
    area: area?.name,
    assignedAt: assignment?.activeFrom,
    updatedAt: assignment?.createdAt,
  };
}
function createOfficer(input, managerId) {
  const area = scope(managerId);
  if (
    !area ||
    input.areaId !== area.id ||
    staffUsers.some((user) => user.email === input.email.toLowerCase())
  )
    return null;
  const user = {
    id: id("usr-officer"),
    name: input.name,
    email: input.email.toLowerCase(),
    role: "police_officer",
    area: area.name,
    isActive: true,
    passwordHash: hashPassword(input.password),
  };
  staffUsers.push(user);
  officerAssignments.push({
    id: id("officer-assign"),
    officerId: user.id,
    areaId: area.id,
    managerId,
    activeFrom: new Date().toISOString().slice(0, 10),
    active: true,
    createdAt: new Date().toISOString(),
  });
  admin.audit(managerId, "POLICE_OFFICER_CREATED", "user", user.id, {
    areaId: area.id,
  });
  return officerView(user, area.id);
}
function updateOfficer(idValue, input, managerId) {
  const area = scope(managerId);
  const user = officers(area?.id).find((item) => item.id === idValue);
  if (!user) return null;
  if (input.name) user.name = input.name;
  if (typeof input.isActive === "boolean") user.isActive = input.isActive;
  admin.audit(
    managerId,
    input.isActive === false
      ? "POLICE_OFFICER_DEACTIVATED"
      : "POLICE_OFFICER_UPDATED",
    "user",
    user.id,
    {},
  );
  return officerView(user, area.id);
}
function assignOfficer(officerId, areaId, managerId) {
  const area = scope(managerId);
  if (!area || area.id !== areaId) return null;
  const user = staffUsers.find(
    (item) => item.id === officerId && item.role === "police_officer",
  );
  if (!user) return null;
  officerAssignments
    .filter((item) => item.officerId === officerId && item.active)
    .forEach((item) => {
      item.active = false;
      item.activeTo = new Date().toISOString().slice(0, 10);
    });
  const assignment = {
    id: id("officer-assign"),
    officerId,
    areaId,
    managerId,
    activeFrom: new Date().toISOString().slice(0, 10),
    active: true,
    createdAt: new Date().toISOString(),
  };
  officerAssignments.push(assignment);
  user.area = area.name;
  admin.audit(
    managerId,
    "POLICE_OFFICER_ASSIGNED",
    "officer_area_assignment",
    assignment.id,
    { officerId, areaId },
  );
  return assignment;
}
function scopedChallans(managerId) {
  const area = scope(managerId);
  return area
    ? ownerService.state.challans.filter(
        (challan) => (challan.areaId ?? "area-001") === area.id,
      )
    : [];
}
function reports(managerId, filter = {}) {
  const challans = scopedChallans(managerId).filter(
    (item) =>
      !filter.paymentStatus || item.paymentStatus === filter.paymentStatus,
  );
  const payments = ownerService.state.payments.filter((payment) =>
    challans.some((challan) => challan.id === payment.challanId),
  );
  const imposed = challans.reduce((sum, item) => sum + Number(item.total), 0);
  const collected = payments
    .filter((item) => item.status === "successful")
    .reduce((sum, item) => sum + Number(item.amount), 0);
  const violations = challans.flatMap((item) => item.violations);
  const byViolation = Object.values(
    violations.reduce((result, item) => {
      result[item.type] = (result[item.type] ?? 0) + 1;
      return result;
    }, {}),
  );
  const violationRows = Object.entries(
    violations.reduce((result, item) => {
      result[item.type] = (result[item.type] ?? 0) + 1;
      return result;
    }, {}),
  ).map(([label, value]) => ({ label, value }));
  return {
    summary: {
      challans: challans.length,
      finesImposed: imposed.toFixed(2),
      finesCollected: collected.toFixed(2),
      outstanding: (imposed - collected).toFixed(2),
      pendingPayments: payments.filter((item) =>
        ["pending", "awaiting_confirmation"].includes(item.status),
      ).length,
      totalViolations: violations.length,
    },
    violationRows,
    paymentRows: ["paid", "unpaid", "awaiting_confirmation"].map((status) => ({
      label: status,
      value: challans.filter((item) => item.paymentStatus === status).length,
    })),
    officerRows: officers(scope(managerId)?.id).map((officer) => ({
      label: officer.name,
      value: challans.filter((item) => item.officerId === officer.id).length,
    })),
    records: challans,
    generatedAt: new Date().toISOString(),
  };
}
function managerAppeals(managerId) {
  const ids = new Set(scopedChallans(managerId).map((item) => item.id));
  return ownerService.state.appeals.filter((appeal) =>
    ids.has(appeal.challanId),
  );
}
function updateAppeal(idValue, input, managerId) {
  const appeal = managerAppeals(managerId).find((item) => item.id === idValue);
  if (
    !appeal ||
    !["under_review", "approved", "rejected"].includes(input.status)
  )
    return null;
  if (appeal.status === input.status) return { duplicate: true, appeal };
  const previous = appeal.status;
  appeal.status = input.status;
  appeal.history.push({
    status: input.status,
    previousStatus: previous,
    note: input.note,
    at: new Date().toISOString(),
    actor: managerId,
  });
  ownerService.notify(
    appeal.ownerId,
    "Appeal status updated",
    `Appeal ${appeal.reference} is now ${input.status.replace(/_/g, " ")}.`,
    "appeal",
    appeal.reference,
    "/owner/appeals",
  );
  admin.audit(managerId, "APPEAL_STATUS_UPDATED", "appeal", appeal.id, {
    previous,
    status: input.status,
  });
  return { appeal, duplicate: false };
}
function overview(managerId) {
  const area = scope(managerId);
  if (!area) return null;
  const report = reports(managerId);
  const appeals = managerAppeals(managerId);
  return {
    manager: {
      name: staffUsers.find((user) => user.id === managerId)?.name,
      designation: "Area Manager",
      area: area.name,
    },
    area,
    metrics: [
      { label: "Challans issued", value: String(report.summary.challans) },
      {
        label: "Outstanding fines",
        value: `₹${Number(report.summary.outstanding).toFixed(2)}`,
      },
      {
        label: "Active officers",
        value: String(
          officers(area.id).filter((item) => item.isActive !== false).length,
        ),
      },
      {
        label: "Appeals awaiting review",
        value: String(
          appeals.filter((item) =>
            ["submitted", "under_review"].includes(item.status),
          ).length,
        ),
      },
    ],
    recentActivity: [
      ...ownerService.state.challans.map((item) => ({
        type: "challan",
        label: `${item.number} issued`,
        at: item.issuedAt,
      })),
      ...appeals.map((item) => ({
        type: "appeal",
        label: `${item.reference} ${item.status.replace(/_/g, " ")}`,
        at: item.submittedAt,
      })),
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 8),
  };
}
module.exports = {
  scope,
  officers,
  officerView,
  createOfficer,
  updateOfficer,
  assignOfficer,
  officerAssignments,
  reports,
  managerAppeals,
  updateAppeal,
  overview,
};
