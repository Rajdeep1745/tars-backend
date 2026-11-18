const express = require("express");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const { authenticate, allowRoles } = require("../auth/auth.middleware");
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
  email: z.string().email(),
  password: z.string().min(12).max(128),
  areaId: z.string().uuid(),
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
  if (error.code === "23505")
    return failure(
      response,
      409,
      "CONFLICT",
      "A record with those unique values already exists.",
    );
  return unavailable(response);
}

router.use(authenticate, allowRoles("system_admin"));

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
router.get("/areas", async (_request, response) => {
  try {
    return success(response, await repository.listAreas());
  } catch {
    return unavailable(response);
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
    return result
      ? success(response.status(201), result)
      : failure(
          response,
          400,
          "INVALID_ASSIGNMENT",
          "Choose an active area and an area-manager account.",
        );
  } catch {
    return unavailable(response);
  }
});
router.delete("/area-managers/:id", async (request, response) => {
  try {
    const manager = await repository.deactivateManager(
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
