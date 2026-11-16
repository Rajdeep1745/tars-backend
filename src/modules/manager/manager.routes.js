const express = require("express");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const { authenticate, allowRoles } = require("../auth/auth.middleware");
const service = require("./manager.service");
const staffRepository = require("../auth/staff.repository");
const admin = require("../administration/administration.service");
const { staffUsers } = require("../auth/auth.service");
const ownerRepository = require("../owner/owner.repository");

const router = express.Router();
router.use(authenticate, allowRoles("area_manager"));

async function scopeFor(request, response) {
  let area = service.scope(request.session.userId);
  if (!area && staffRepository.isDatabaseConfigured()) {
    try {
      const manager = await staffRepository.findManagerScope(
        request.session.userId,
      );
      if (manager) {
        admin.hydrateManager(manager);
        area = service.scope(request.session.userId);
      }
    } catch {
      return (
        failure(
          response,
          503,
          "DATABASE_UNAVAILABLE",
          "The jurisdiction service is temporarily unavailable.",
        ),
        null
      );
    }
  }
  if (!area) {
    failure(
      response,
      403,
      "JURISDICTION_ASSIGNMENT_REQUIRED",
      "An active jurisdiction assignment is required.",
    );
    return null;
  }
  return area;
}
function parse(schema, request, response) {
  const result = schema.safeParse(request.body);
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

router.get("/overview", async (request, response) => {
  if (!(await scopeFor(request, response))) return;
  return success(response, service.overview(request.session.userId));
});
router.get("/officers", async (request, response) => {
  const area = await scopeFor(request, response);
  if (!area) return;
  const query = String(request.query.q ?? "").toLowerCase();
  const items = service
    .officers(area.id)
    .filter(
      (item) =>
        !query || `${item.name} ${item.email}`.toLowerCase().includes(query),
    )
    .map((item) => service.officerView(item, area.id));
  return success(response, items);
});
router.post("/officers", async (request, response) => {
  if (!(await scopeFor(request, response))) return;
  const body = parse(
    z.object({
      name: z.string().min(3),
      email: z.string().email(),
      password: z.string().min(12),
      areaId: z.string().min(1),
    }),
    request,
    response,
  );
  if (!body) return;
  const officer = service.createOfficer(body, request.session.userId);
  return officer
    ? success(response.status(201), officer)
    : failure(
        response,
        409,
        "OFFICER_PROVISIONING_DENIED",
        "The email is already used or area is outside your jurisdiction.",
      );
});
router.patch("/officers/:id", async (request, response) => {
  if (!(await scopeFor(request, response))) return;
  const body = parse(
    z
      .object({
        name: z.string().min(3).optional(),
        isActive: z.boolean().optional(),
      })
      .refine((value) => value.name || typeof value.isActive === "boolean"),
    request,
    response,
  );
  if (!body) return;
  const officer = service.updateOfficer(
    request.params.id,
    body,
    request.session.userId,
  );
  return officer
    ? success(response, officer)
    : failure(
        response,
        404,
        "OFFICER_NOT_FOUND",
        "Officer is outside your jurisdiction.",
      );
});
router.get("/assignments", async (request, response) => {
  const area = await scopeFor(request, response);
  if (!area) return;
  const data = service.officerAssignments
    .filter((item) => item.areaId === area.id)
    .map((item) => ({
      ...item,
      officer: service.officerView(
        staffUsers.find((user) => user.id === item.officerId),
        area.id,
      ),
    }));
  return success(response, data);
});
router.post("/assignments", async (request, response) => {
  if (!(await scopeFor(request, response))) return;
  const body = parse(
    z.object({ officerId: z.string().min(1), areaId: z.string().min(1) }),
    request,
    response,
  );
  if (!body) return;
  const assignment = service.assignOfficer(
    body.officerId,
    body.areaId,
    request.session.userId,
  );
  return assignment
    ? success(response.status(201), assignment)
    : failure(
        response,
        403,
        "ASSIGNMENT_DENIED",
        "Officer or area is outside your jurisdiction.",
      );
});
router.get("/reports", async (request, response) => {
  if (!(await scopeFor(request, response))) return;
  return success(
    response,
    service.reports(request.session.userId, {
      paymentStatus: request.query.paymentStatus,
    }),
  );
});
router.get("/appeals", async (request, response) => {
  if (!(await scopeFor(request, response))) return;
  try {
    return success(
      response,
      ownerRepository.isDatabaseConfigured()
        ? await ownerRepository.listManagerAppeals(request.session.userId)
        : service.managerAppeals(request.session.userId),
    );
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Appeals are temporarily unavailable.",
    );
  }
});
router.patch("/appeals/:id/status", async (request, response) => {
  if (!(await scopeFor(request, response))) return;
  const body = parse(
    z.object({
      status: z.enum(["under_review", "approved", "rejected"]),
      note: z.string().min(5).max(1000),
    }),
    request,
    response,
  );
  if (!body) return;
  try {
    const result = ownerRepository.isDatabaseConfigured()
      ? await ownerRepository.updateManagerAppeal(
          request.session.userId,
          request.params.id,
          body,
        )
      : service.updateAppeal(request.params.id, body, request.session.userId);
    return result
      ? success(response, result)
      : failure(
          response,
          404,
          "APPEAL_NOT_FOUND",
          "Appeal is outside your jurisdiction.",
        );
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The appeal decision could not be saved.",
    );
  }
});
module.exports = { managerRouter: router };
