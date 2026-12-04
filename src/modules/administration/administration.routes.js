const express = require("express");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const {
  authenticate,
  allowRoles,
  verifyAccount,
} = require("../auth/auth.middleware");
const repository = require("./administration.repository");

const router = express.Router();
const violationSchema = z.object({
  code: z.string().trim().min(3).max(32),
  name: z.string().trim().min(3).max(100),
  description: z.string().trim().max(300).optional().default(""),
  amount: z.coerce.number().positive().max(1000000),
  effectiveFrom: z.string().date(),
});
const violationUpdateSchema = z.union([
  violationSchema,
  z.object({ isActive: z.boolean() }),
]);
const managerSchema = z.object({
  name: z.string().trim().min(3).max(100),
  mobile: z.string().regex(/^\d{10}$/),
  areaId: z.string().uuid(),
});
const areaSchema = z.object({
  name: z.string().trim().min(2).max(100),
  address: z.string().trim().min(5).max(300),
  isActive: z.boolean(),
});
const assignmentSchema = z.object({
  managerId: z.string().uuid(),
  areaId: z.string().uuid(),
  activeFrom: z.string().date(),
});

function parse(schema, body, response) {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  failure(
    response,
    400,
    "VALIDATION_ERROR",
    "Please correct the highlighted fields.",
    result.error.flatten().fieldErrors,
  );
  return null;
}

function unavailable(response) {
  return failure(
    response,
    503,
    "DATABASE_UNAVAILABLE",
    "The administration database is unavailable.",
  );
}

function databaseError(response, error) {
  if (error.code === "INVALID_FINE_DATE")
    return failure(response, 400, error.code, error.message);

  if (
    error.code === "23505" &&
    error.constraint ===
      "scheduled_fine_changes_violation_type_id_effective_from_key"
  )
    return failure(
      response,
      409,
      "FINE_DATE_CONFLICT",
      "A fine rate already exists for that effective date. Choose another date.",
      { effectiveFrom: ["Choose a date without an existing fine rate."] },
    );
  if (error.code === "23505")
    return failure(
      response,
      409,
      "CONFLICT",
      "A record with those unique values already exists.",
    );
  return unavailable(response);
}

router.use(authenticate, allowRoles("system_admin"), verifyAccount);

router.get("/overview", async (_request, response) => {
  try {
    return success(response, await repository.overview());
  } catch {
    return unavailable(response);
  }
});
router.get("/violation-types", async (_request, response) => {
  try {
    return success(response, await repository.listViolationTypes());
  } catch {
    return unavailable(response);
  }
});
router.post("/violation-types", async (request, response) => {
  const body = parse(violationSchema, request.body, response);
  if (!body) return;
  try {
    return success(
      response.status(201),
      await repository.createViolation(body, request.session.userId),
    );
  } catch (error) {
    return databaseError(response, error);
  }
});
router.patch("/violation-types/:id", async (request, response) => {
  const body = parse(violationUpdateSchema, request.body, response);
  if (!body) return;
  try {
    const item = await repository.updateViolation(
      request.params.id,
      body,
      request.session.userId,
    );
    return item
      ? success(response, item)
      : failure(
          response,
          404,
          "NOT_FOUND",
          "That violation type no longer exists.",
        );
  } catch (error) {
    return databaseError(response, error);
  }
});
router.delete(
  "/violation-types/:id/scheduled-changes/:changeId",
  async (request, response) => {
    const params = z
      .object({ id: z.string().uuid(), changeId: z.string().uuid() })
      .safeParse(request.params);
    if (!params.success)
      return failure(
        response,
        400,
        "VALIDATION_ERROR",
        "Choose a valid scheduled fine change.",
      );
    try {
      const cancelled = await repository.cancelScheduledFineChange(
        params.data.id,
        params.data.changeId,
        request.session.userId,
      );
      return cancelled
        ? success(response, cancelled)
        : failure(
            response,
            404,
            "SCHEDULED_CHANGE_NOT_FOUND",
            "This change has already taken effect or is no longer scheduled. Refresh the violation list.",
          );
    } catch {
      return unavailable(response);
    }
  },
);
router.get("/areas", async (_request, response) => {
  try {
    return success(response, await repository.listAreas());
  } catch {
    return unavailable(response);
  }
});
router.post("/areas", async (request, response) => {
  const body = parse(areaSchema, request.body, response);
  if (!body) return;
  try {
    return success(
      response.status(201),
      await repository.createArea(body, request.session.userId),
    );
  } catch (error) {
    return databaseError(response, error);
  }
});
router.patch("/areas/:id", async (request, response) => {
  const areaId = z.string().uuid().safeParse(request.params.id);
  if (!areaId.success)
    return failure(response, 400, "VALIDATION_ERROR", "Choose a valid area.");
  const body = parse(areaSchema, request.body, response);
  if (!body) return;
  try {
    const area = await repository.updateArea(
      areaId.data,
      body,
      request.session.userId,
    );
    return area
      ? success(response, area)
      : failure(response, 404, "NOT_FOUND", "That area no longer exists.");
  } catch (error) {
    return databaseError(response, error);
  }
});
router.get("/area-managers", async (_request, response) => {
  try {
    return success(response, await repository.listManagers());
  } catch {
    return unavailable(response);
  }
});
router.post("/area-managers", async (request, response) => {
  const body = parse(managerSchema, request.body, response);
  if (!body) return;
  try {
    const result = await repository.createManager(body, request.session.userId);
    if (result.error === "AREA_ALREADY_ASSIGNED")
      return failure(
        response,
        409,
        result.error,
        `This area is already assigned to ${result.assignedTo.join(", ")}.`,
      );
    return result.error
      ? failure(response, 400, result.error, "Choose an active jurisdiction.")
      : success(response.status(201), result);
  } catch (error) {
    return databaseError(response, error);
  }
});
router.post("/area-manager-assignments", async (request, response) => {
  const body = parse(assignmentSchema, request.body, response);
  if (!body) return;
  try {
    const result = await repository.assignManager(body, request.session.userId);
    if (result.error === "AREA_ALREADY_ASSIGNED")
      return failure(
        response,
        409,
        result.error,
        `This area is already assigned to ${result.assignedTo.join(", ")}.`,
      );
    return result.error
      ? failure(
          response,
          400,
          "INVALID_ASSIGNMENT",
          "Choose an active area and an area-manager account.",
        )
      : success(response.status(201), result);
  } catch {
    return unavailable(response);
  }
});
router.delete(
  "/area-manager-assignments/:managerId",
  async (request, response) => {
    const managerId = z.string().uuid().safeParse(request.params.managerId);
    if (!managerId.success)
      return failure(
        response,
        400,
        "VALIDATION_ERROR",
        "Choose a valid area manager.",
      );
    try {
      const assignment = await repository.removeManagerAssignment(
        managerId.data,
        request.session.userId,
      );
      return assignment
        ? success(response, { id: assignment.id, removed: true })
        : failure(
            response,
            404,
            "NOT_FOUND",
            "That manager has no active area assignment.",
          );
    } catch {
      return unavailable(response);
    }
  },
);
router.delete("/area-managers/:id", async (request, response) => {
  try {
    const manager = await repository.removeManager(
      request.params.id,
      request.session.userId,
    );
    return manager
      ? success(response, { id: manager.id, removed: true })
      : failure(
          response,
          404,
          "NOT_FOUND",
          "That area-manager account no longer exists.",
        );
  } catch {
    return unavailable(response);
  }
});
router.get("/audit-logs", async (_request, response) => {
  try {
    return success(response, await repository.listAuditLogs());
  } catch {
    return unavailable(response);
  }
});

module.exports = {
  administrationRouter: router,
  violationSchema,
  violationUpdateSchema,
};
