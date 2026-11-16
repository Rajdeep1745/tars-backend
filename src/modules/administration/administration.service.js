const crypto = require("crypto");
const { staffUsers, hashPassword } = require("../auth/auth.service");

const violationTypes = [
  {
    id: "vio-001",
    code: "SIGNAL-RED",
    name: "Red light violation",
    category: "Signal compliance",
    description: "Crossing a signal after it turns red.",
    isActive: true,
    updatedAt: "2026-11-14T08:30:00.000Z",
  },
  {
    id: "vio-002",
    code: "SPEED-OVER",
    name: "Overspeeding",
    category: "Road safety",
    description: "Exceeding the posted speed limit.",
    isActive: true,
    updatedAt: "2026-11-13T10:15:00.000Z",
  },
  {
    id: "vio-003",
    code: "HELMET-NONE",
    name: "Helmet not worn",
    category: "Protective equipment",
    description: "Rider or pillion passenger without an approved helmet.",
    isActive: true,
    updatedAt: "2026-11-11T09:00:00.000Z",
  },
];
const fineRules = [
  {
    id: "fine-001",
    violationTypeId: "vio-001",
    amount: 1000,
    effectiveFrom: "2026-01-01",
    status: "active",
  },
  {
    id: "fine-002",
    violationTypeId: "vio-002",
    amount: 2000,
    effectiveFrom: "2026-01-01",
    status: "active",
  },
  {
    id: "fine-003",
    violationTypeId: "vio-003",
    amount: 500,
    effectiveFrom: "2026-01-01",
    status: "active",
  },
];
const areas = [
  {
    id: "area-001",
    name: "Bengaluru Central",
    code: "BLR-CEN",
    isActive: true,
  },
  { id: "area-002", name: "Bengaluru East", code: "BLR-EAS", isActive: true },
  { id: "area-003", name: "Bengaluru South", code: "BLR-SOU", isActive: true },
];
const assignments = [
  {
    id: "assign-001",
    managerId: "usr-manager-001",
    areaId: "area-001",
    activeFrom: "2026-01-01",
    active: true,
  },
];
const auditLogs = [];

function id(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}
function audit(actor, action, resourceType, resourceId, context = {}) {
  const event = {
    id: id("audit"),
    actor,
    action,
    resourceType,
    resourceId,
    context,
    createdAt: new Date().toISOString(),
  };
  auditLogs.unshift(event);
  return event;
}
function getViolation(idValue) {
  return violationTypes.find((item) => item.id === idValue);
}
function managerView(user) {
  const assignment = assignments.find(
    (item) => item.managerId === user.id && item.active,
  );
  const area =
    assignment && areas.find((item) => item.id === assignment.areaId);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isActive: user.isActive !== false,
    area: area?.name ?? "Unassigned",
    areaId: area?.id ?? null,
  };
}
function activeAreaForManager(managerId) {
  const assignment = assignments.find(
    (item) => item.managerId === managerId && item.active,
  );
  return (
    assignment &&
    areas.find((item) => item.id === assignment.areaId && item.isActive)
  );
}
function hydrateManager(user) {
  let manager = staffUsers.find((item) => item.id === user.id);
  if (!manager) {
    manager = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: "area_manager",
      area: user.area,
      isActive: user.isActive,
    };
    staffUsers.push(manager);
  } else
    Object.assign(manager, {
      name: user.name,
      email: user.email,
      role: "area_manager",
      area: user.area,
      isActive: user.isActive,
    });
  const area = areas.find((item) => item.name === user.area);
  if (
    area &&
    !assignments.some((item) => item.managerId === user.id && item.active)
  )
    assignments.push({
      id: id("assign"),
      managerId: user.id,
      areaId: area.id,
      activeFrom: new Date().toISOString().slice(0, 10),
      active: true,
    });
  return manager;
}
function createViolation(input, actor) {
  const item = {
    id: id("vio"),
    ...input,
    code: input.code.toUpperCase(),
    isActive: true,
    updatedAt: new Date().toISOString(),
  };
  violationTypes.push(item);
  audit(actor, "VIOLATION_TYPE_CREATED", "violation_type", item.id, {
    code: item.code,
  });
  return item;
}
function updateViolation(idValue, input, actor) {
  const item = getViolation(idValue);
  if (!item) return null;
  Object.assign(item, input, {
    code: input.code ? input.code.toUpperCase() : item.code,
    updatedAt: new Date().toISOString(),
  });
  audit(actor, "VIOLATION_TYPE_UPDATED", "violation_type", item.id, {
    active: item.isActive,
  });
  return item;
}
function createFineRule(input, actor) {
  const rule = { id: id("fine"), ...input, status: "active" };
  fineRules.push(rule);
  audit(actor, "FINE_RULE_CREATED", "fine_rule", rule.id, {
    violationTypeId: rule.violationTypeId,
    effectiveFrom: rule.effectiveFrom,
    amount: rule.amount,
  });
  return rule;
}
function updateFineRule(idValue, input, actor) {
  const rule = fineRules.find((item) => item.id === idValue);
  if (!rule) return null;
  Object.assign(rule, input);
  audit(
    actor,
    input.status === "inactive" ? "FINE_RULE_DEACTIVATED" : "FINE_RULE_UPDATED",
    "fine_rule",
    rule.id,
    {
      violationTypeId: rule.violationTypeId,
      effectiveFrom: rule.effectiveFrom,
      amount: rule.amount,
    },
  );
  return rule;
}
function createManager(input, actor) {
  const user = {
    id: id("usr-manager"),
    name: input.name,
    email: input.email.toLowerCase(),
    role: "area_manager",
    area: "Unassigned",
    isActive: true,
    passwordHash: hashPassword(input.password),
  };
  staffUsers.push(user);
  audit(actor, "AREA_MANAGER_CREATED", "user", user.id, { email: user.email });
  return user;
}
function assignManager(input, actor) {
  const user = staffUsers.find(
    (item) => item.id === input.managerId && item.role === "area_manager",
  );
  const area = areas.find((item) => item.id === input.areaId && item.isActive);
  if (!user || !area) return null;
  assignments
    .filter((item) => item.managerId === user.id && item.active)
    .forEach((item) => {
      item.active = false;
    });
  const assignment = {
    id: id("assign"),
    managerId: user.id,
    areaId: area.id,
    activeFrom: input.activeFrom,
    active: true,
  };
  assignments.push(assignment);
  user.area = area.name;
  audit(
    actor,
    "AREA_MANAGER_ASSIGNED",
    "area_manager_assignment",
    assignment.id,
    { managerId: user.id, areaId: area.id, activeFrom: input.activeFrom },
  );
  return { assignment, manager: managerView(user) };
}
function deleteManager(idValue, actor) {
  const index = staffUsers.findIndex(
    (item) => item.id === idValue && item.role === "area_manager",
  );
  if (index < 0) return null;
  const [removed] = staffUsers.splice(index, 1);
  for (let index = assignments.length - 1; index >= 0; index -= 1)
    if (assignments[index].managerId === idValue) assignments.splice(index, 1);
  audit(actor, "AREA_MANAGER_REMOVED", "user", removed.id, {
    email: removed.email,
  });
  return removed;
}
function setManagerActive(idValue, isActive, actor) {
  const user = staffUsers.find(
    (item) => item.id === idValue && item.role === "area_manager",
  );
  if (!user) return null;
  user.isActive = isActive;
  audit(
    actor,
    isActive ? "AREA_MANAGER_ACTIVATED" : "AREA_MANAGER_DEACTIVATED",
    "user",
    user.id,
    {},
  );
  return user;
}

module.exports = {
  violationTypes,
  fineRules,
  areas,
  auditLogs,
  managerView,
  activeAreaForManager,
  hydrateManager,
  createViolation,
  updateViolation,
  createFineRule,
  updateFineRule,
  createManager,
  assignManager,
  deleteManager,
  setManagerActive,
  audit,
};
