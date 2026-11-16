const express = require("express");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const { authenticate, allowRoles } = require("../auth/auth.middleware");
const { staffUsers } = require("../auth/auth.service");
const admin = require("./administration.service");
const staffRepository = require("../auth/staff.repository");

const router = express.Router();
const violationSchema = z.object({
  code: z.string().trim().min(3).max(32),
  name: z.string().trim().min(3).max(100),
  category: z.string().trim().min(3).max(80),
  description: z.string().trim().min(5).max(300),
});
const fineRuleSchema = z.object({
  violationTypeId: z.string().min(1),
  amount: z.coerce.number().positive().max(1000000),
  effectiveFrom: z.string().date(),
});
const managerSchema = z.object({
  name: z.string().trim().min(3).max(100),
  email: z.string().email(),
  password: z.string().min(12).max(128),
  areaId: z.string().min(1),
});
const assignmentSchema = z.object({
  managerId: z.string().min(1),
  areaId: z.string().min(1),
  activeFrom: z.string().date(),
});
function parse(schema, body, response) {
  const result = schema.safeParse(body);
  return result.success
    ? result.data
    : (failure(
        response,
        400,
        "VALIDATION_ERROR",
        "Please correct the highlighted fields.",
        result.error.flatten().fieldErrors,
      ),
      null);
}

router.use(authenticate, allowRoles("system_admin"));
router.get("/overview", (request, response) =>
  success(response, {
    metrics: [
      {
        label: "Active violation types",
        value: String(
          admin.violationTypes.filter((item) => item.isActive).length,
        ),
        detail: "Available to officers",
      },
      {
        label: "Fine rules",
        value: String(admin.fineRules.length),
        detail: "Effective-dated rules",
      },
      {
        label: "Area managers",
        value: String(
          staffUsers.filter(
            (item) => item.role === "area_manager" && item.isActive !== false,
          ).length,
        ),
        detail: "Provisioned accounts",
      },
      {
        label: "Audit events",
        value: String(admin.auditLogs.length + 24),
        detail: "Traceable changes",
      },
    ],
    recentAudit: admin.auditLogs.slice(0, 5),
  }),
);
router.get("/violation-types", (_request, response) =>
  success(response, admin.violationTypes),
);
router.post("/violation-types", (request, response) => {
  const body = parse(violationSchema, request.body, response);
  if (!body) return;
  if (
    admin.violationTypes.some((item) => item.code === body.code.toUpperCase())
  )
    return failure(
      response,
      409,
      "VIOLATION_CODE_EXISTS",
      "A violation type already uses that code.",
    );
  return success(
    response.status(201),
    admin.createViolation(body, request.session.name),
  );
});
router.patch("/violation-types/:id", (request, response) => {
  const body = parse(
    violationSchema.partial().extend({ isActive: z.boolean().optional() }),
    request.body,
    response,
  );
  if (!body) return;
  const item = admin.updateViolation(
    request.params.id,
    body,
    request.session.name,
  );
  return item
    ? success(response, item)
    : failure(
        response,
        404,
        "NOT_FOUND",
        "That violation type no longer exists.",
      );
});
router.get("/fine-rules", (_request, response) =>
  success(
    response,
    admin.fineRules.map((rule) => ({
      ...rule,
      violation:
        admin.violationTypes.find((item) => item.id === rule.violationTypeId)
          ?.name ?? "Unknown violation",
    })),
  ),
);
router.post("/fine-rules", (request, response) => {
  const body = parse(fineRuleSchema, request.body, response);
  if (!body) return;
  if (
    !admin.violationTypes.some(
      (item) => item.id === body.violationTypeId && item.isActive,
    )
  )
    return failure(
      response,
      400,
      "INVALID_VIOLATION_TYPE",
      "Choose an active violation type.",
    );
  return success(
    response.status(201),
    admin.createFineRule(body, request.session.name),
  );
});
router.patch("/fine-rules/:id", (request, response) => {
  const body = parse(
    fineRuleSchema
      .partial()
      .extend({ status: z.enum(["active", "inactive"]).optional() }),
    request.body,
    response,
  );
  if (!body) return;
  if (
    body.violationTypeId &&
    !admin.violationTypes.some(
      (item) => item.id === body.violationTypeId && item.isActive,
    )
  )
    return failure(
      response,
      400,
      "INVALID_VIOLATION_TYPE",
      "Choose an active violation type.",
    );
  const rule = admin.updateFineRule(
    request.params.id,
    body,
    request.session.name,
  );
  return rule
    ? success(response, rule)
    : failure(response, 404, "NOT_FOUND", "That fine rule no longer exists.");
});
router.get("/areas", async (_request, response) => {
  try {
    return success(
      response,
      staffRepository.isDatabaseConfigured()
        ? await staffRepository.listAreas()
        : admin.areas,
    );
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The administration database is unavailable.",
    );
  }
});
router.get("/area-managers", async (_request, response) => {
  try {
    return success(
      response,
      staffRepository.isDatabaseConfigured()
        ? await staffRepository.listManagers()
        : staffUsers
            .filter((item) => item.role === "area_manager")
            .map(admin.managerView),
    );
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The administration database is unavailable.",
    );
  }
});
router.post("/area-managers", async (request, response) => {
  const body = parse(managerSchema, request.body, response);
  if (!body) return;
  if (staffRepository.isDatabaseConfigured()) {
    try {
      const manager = await staffRepository.createManager(
        body,
        request.session.userId,
      );
      return manager.error
        ? failure(
            response,
            400,
            manager.error,
            "Choose an active jurisdiction.",
          )
        : success(response.status(201), manager);
    } catch (error) {
      return error.code === "23505"
        ? failure(
            response,
            409,
            "EMAIL_EXISTS",
            "An account already uses that email address.",
          )
        : failure(
            response,
            503,
            "DATABASE_UNAVAILABLE",
            "The administration database is unavailable.",
          );
    }
  }
  if (staffUsers.some((item) => item.email === body.email.toLowerCase()))
    return failure(
      response,
      409,
      "EMAIL_EXISTS",
      "An account already uses that email address.",
    );
  if (!admin.areas.some((area) => area.id === body.areaId && area.isActive))
    return failure(
      response,
      400,
      "INVALID_ASSIGNMENT",
      "Choose an active jurisdiction.",
    );
  const manager = admin.createManager(body, request.session.name);
  const result = admin.assignManager(
    {
      managerId: manager.id,
      areaId: body.areaId,
      activeFrom: new Date().toISOString().slice(0, 10),
    },
    request.session.name,
  );
  return success(response.status(201), result.manager);
});
router.post("/area-manager-assignments", (request, response) => {
  const body = parse(assignmentSchema, request.body, response);
  if (!body) return;
  const result = admin.assignManager(body, request.session.name);
  return result
    ? success(response.status(201), result)
    : failure(
        response,
        400,
        "INVALID_ASSIGNMENT",
        "Choose an active area and an area-manager account.",
      );
});
router.delete("/area-managers/:id", (request, response) => {
  const manager = admin.deleteManager(request.params.id, request.session.name);
  return manager
    ? success(response, { id: manager.id, removed: true })
    : failure(
        response,
        404,
        "NOT_FOUND",
        "That area-manager account no longer exists.",
      );
});
router.get("/audit-logs", (_request, response) =>
  success(response, admin.auditLogs),
);
module.exports = { administrationRouter: router };
