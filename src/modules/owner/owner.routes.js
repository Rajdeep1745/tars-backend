const express = require("express");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const { authenticate, allowRoles } = require("../auth/auth.middleware");
const service = require("./owner.service");
const repository = require("./owner.repository");

const router = express.Router();
router.use(authenticate, allowRoles("vehicle_owner"));
const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(50).default(20);
function ownerId(request) {
  return request.session.userId;
}
function invalid(response, result) {
  return failure(
    response,
    400,
    "VALIDATION_ERROR",
    "Please correct the highlighted fields.",
    result.error.flatten().fieldErrors,
  );
}
function paged(response, items, query) {
  const parsed = z.object({ page, limit }).safeParse(query);
  if (!parsed.success) return invalid(response, parsed);
  const start = (parsed.data.page - 1) * parsed.data.limit;
  return success(response, items.slice(start, start + parsed.data.limit), {
    page: parsed.data.page,
    limit: parsed.data.limit,
    total: items.length,
  });
}

router.get("/dashboard", async (request, response) => {
  try {
    return success(
      response,
      repository.isDatabaseConfigured()
        ? await repository.ownerDashboard(ownerId(request))
        : service.dashboard(ownerId(request), request.query.vehicleId),
    );
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Your vehicle records are temporarily unavailable.",
    );
  }
});
router.get("/vehicles", async (request, response) => {
  try {
    const dashboard = repository.isDatabaseConfigured()
      ? await repository.ownerDashboard(ownerId(request))
      : null;
    return success(
      response,
      dashboard ? dashboard.vehicles : service.ownerVehicles(ownerId(request)),
    );
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Your vehicle records are temporarily unavailable.",
    );
  }
});
router.get("/profile", (request, response) =>
  success(response, {
    name: request.session.name,
    mobile: "9876543210",
    licenceNumber: "KA01 20210001234",
  }),
);
router.get("/challans", async (request, response) => {
  try {
    if (repository.isDatabaseConfigured())
      return success(response, await repository.listChallans(ownerId(request)));
    const vehicleId = request.query.vehicleId;
    if (vehicleId && !service.ownVehicle(ownerId(request), vehicleId))
      return failure(
        response,
        404,
        "VEHICLE_NOT_FOUND",
        "Vehicle record was not found.",
      );
    return paged(
      response,
      service.list(
        ownerId(request),
        service.state.challans,
        (item) => !vehicleId || item.vehicleId === vehicleId,
      ),
      request.query,
    );
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Your challans are temporarily unavailable.",
    );
  }
});
router.get("/challans/:id", (request, response) => {
  const challan = service.ownChallan(ownerId(request), request.params.id);
  return challan
    ? success(response, challan)
    : failure(
        response,
        404,
        "CHALLAN_NOT_FOUND",
        "Challan record was not found.",
      );
});
router.get("/vehicles/:id/history", (request, response) => {
  if (!service.ownVehicle(ownerId(request), request.params.id))
    return failure(
      response,
      404,
      "VEHICLE_NOT_FOUND",
      "Vehicle record was not found.",
    );
  return paged(
    response,
    service.list(
      ownerId(request),
      service.state.challans,
      (item) => item.vehicleId === request.params.id,
    ),
    request.query,
  );
});
router.post("/challans/:id/payment-intents", (request, response) => {
  const result = service.startPayment(ownerId(request), request.params.id);
  if (result.error === "CHALLAN_NOT_FOUND")
    return failure(
      response,
      404,
      result.error,
      "Challan record was not found.",
    );
  if (result.error)
    return failure(
      response,
      409,
      result.error,
      "This challan has already been paid.",
    );
  return success(response, { ...result.payment, reused: result.reused });
});
router.get("/payments", (request, response) =>
  paged(
    response,
    service.list(ownerId(request), service.state.payments),
    request.query,
  ),
);
router.get("/payments/:id", (request, response) => {
  const payment = service.ownPayment(ownerId(request), request.params.id);
  return payment
    ? success(response, payment)
    : failure(
        response,
        404,
        "PAYMENT_NOT_FOUND",
        "Payment record was not found.",
      );
});
router.get("/appeals", async (request, response) => {
  try {
    return repository.isDatabaseConfigured()
      ? success(response, await repository.listAppeals(ownerId(request)))
      : paged(
          response,
          service.list(ownerId(request), service.state.appeals),
          request.query,
        );
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Your appeals are temporarily unavailable.",
    );
  }
});
router.post("/appeals", async (request, response) => {
  const parsed = z
    .object({
      challanId: z.string().min(1),
      reason: z.string().trim().min(20).max(2000),
      evidence: z
        .array(
          z.object({
            name: z.string().min(1).max(120),
            type: z.enum(["image/jpeg", "image/png", "application/pdf"]),
            size: z
              .number()
              .positive()
              .max(5 * 1024 * 1024),
          }),
        )
        .max(5)
        .optional(),
    })
    .safeParse(request.body);
  if (!parsed.success) return invalid(response, parsed);
  try {
    const result = repository.isDatabaseConfigured()
      ? await repository.createAppeal(ownerId(request), parsed.data)
      : service.createAppeal(ownerId(request), parsed.data);
    if (result.error === "CHALLAN_NOT_FOUND")
      return failure(
        response,
        404,
        result.error,
        "Challan record was not found.",
      );
    if (result.error)
      return failure(
        response,
        409,
        result.error,
        "An active appeal already exists for this challan.",
      );
    return success(response, result.appeal);
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Your appeal could not be saved.",
    );
  }
});
router.get("/notifications", (request, response) =>
  paged(
    response,
    service.list(ownerId(request), service.state.notifications),
    request.query,
  ),
);
router.patch("/notifications/:id/read", (request, response) => {
  const notification = service.ownNotification(
    ownerId(request),
    request.params.id,
  );
  if (!notification)
    return failure(
      response,
      404,
      "NOTIFICATION_NOT_FOUND",
      "Notification record was not found.",
    );
  notification.read = true;
  return success(response, notification);
});
router.post("/notifications/read-all", (request, response) => {
  service
    .list(ownerId(request), service.state.notifications)
    .forEach((item) => {
      item.read = true;
    });
  return success(response, { markedRead: true });
});
module.exports = { ownerRouter: router };
