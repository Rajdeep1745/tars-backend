const express = require("express");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const {
  authenticate,
  allowRoles,
  verifyAccount,
} = require("../auth/auth.middleware");
const repository = require("./owner.repository");

const router = express.Router();
router.use(authenticate, allowRoles("vehicle_owner"), verifyAccount);
const pageSchema = z.coerce.number().int().min(1).default(1);
const limitSchema = z.coerce.number().int().min(1).max(50).default(20);
const challanPaymentStatusSchema = z.enum(["pending", "paid"]);
const MAX_EVIDENCE_BYTES = 15 * 1024 * 1024;
const evidenceSchema = z.object({
  name: z.string().min(1).max(120),
  type: z
    .string()
    .refine(
      repository.isAllowedEvidenceType,
      "Only PDF, PNG and video evidence is allowed.",
    ),
  size: z.number().int().positive().max(MAX_EVIDENCE_BYTES),
  data: z
    .string()
    .min(4)
    .max(Math.ceil((MAX_EVIDENCE_BYTES * 4) / 3) + 4),
});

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
function unavailable(response, message) {
  return failure(response, 503, "DATABASE_UNAVAILABLE", message);
}
function paged(response, items, query) {
  const parsed = z
    .object({ page: pageSchema, limit: limitSchema })
    .safeParse(query);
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
    return success(response, await repository.ownerDashboard(ownerId(request)));
  } catch {
    return unavailable(
      response,
      "Your vehicle records are temporarily unavailable.",
    );
  }
});
router.get("/vehicles", async (request, response) => {
  try {
    return success(
      response,
      (await repository.ownerDashboard(ownerId(request))).vehicles,
    );
  } catch {
    return unavailable(
      response,
      "Your vehicle records are temporarily unavailable.",
    );
  }
});
router.get("/profile", async (request, response) => {
  try {
    const profile = await repository.ownerProfile(ownerId(request));
    return profile
      ? success(response, profile)
      : failure(
          response,
          404,
          "OWNER_NOT_FOUND",
          "Owner profile was not found.",
        );
  } catch {
    return unavailable(response, "Your profile is temporarily unavailable.");
  }
});
router.get("/challans", async (request, response) => {
  const status = challanPaymentStatusSchema.safeParse(
    request.query.paymentStatus,
  );
  if (request.query.paymentStatus && !status.success)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Payment status must be pending or paid.",
      status.error.flatten().fieldErrors,
    );
  try {
    let items = await repository.listChallans(
      ownerId(request),
      status.success ? status.data : undefined,
    );
    if (request.query.vehicleId)
      items = items.filter(
        (item) => item.vehicleId === request.query.vehicleId,
      );
    return paged(response, items, request.query);
  } catch {
    return unavailable(response, "Your challans are temporarily unavailable.");
  }
});
router.get("/challans/:id", async (request, response) => {
  try {
    const challan = await repository.getChallan(
      ownerId(request),
      request.params.id,
    );
    return challan
      ? success(response, challan)
      : failure(
          response,
          404,
          "CHALLAN_NOT_FOUND",
          "Challan record was not found.",
        );
  } catch {
    return unavailable(response, "Your challans are temporarily unavailable.");
  }
});
router.get("/vehicles/:id/history", async (request, response) => {
  try {
    const items = await repository.listVehicleHistory(
      ownerId(request),
      request.params.id,
    );
    return items
      ? paged(response, items, request.query)
      : failure(
          response,
          404,
          "VEHICLE_NOT_FOUND",
          "Vehicle record was not found.",
        );
  } catch {
    return unavailable(response, "Vehicle history is temporarily unavailable.");
  }
});
router.post("/challans/:id/payment-intents", async (request, response) => {
  try {
    const result = await repository.startPayment(
      ownerId(request),
      request.params.id,
    );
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
  } catch {
    return unavailable(response, "The payment request could not be saved.");
  }
});
router.get("/payments", async (request, response) => {
  try {
    return paged(
      response,
      await repository.listPayments(ownerId(request)),
      request.query,
    );
  } catch {
    return unavailable(response, "Your payments are temporarily unavailable.");
  }
});
router.get("/payments/:id", async (request, response) => {
  try {
    const payment = await repository.getPayment(
      ownerId(request),
      request.params.id,
    );
    return payment
      ? success(response, payment)
      : failure(
          response,
          404,
          "PAYMENT_NOT_FOUND",
          "Payment record was not found.",
        );
  } catch {
    return unavailable(response, "Your payments are temporarily unavailable.");
  }
});
router.get("/appeals", async (request, response) => {
  try {
    return paged(
      response,
      await repository.listAppeals(ownerId(request)),
      request.query,
    );
  } catch {
    return unavailable(response, "Your appeals are temporarily unavailable.");
  }
});
router.post("/appeals", async (request, response) => {
  const parsed = z
    .object({
      challanId: z.string().uuid(),
      reason: z.string().trim().min(20).max(2000),
      evidence: z.array(evidenceSchema).max(5).optional(),
    })
    .safeParse(request.body);
  if (!parsed.success) return invalid(response, parsed);
  if (
    parsed.data.evidence?.some(
      (file) => !repository.isValidEvidenceData(file.data, file.size),
    )
  )
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Evidence file data is invalid.",
    );
  try {
    const result = await repository.createAppeal(ownerId(request), parsed.data);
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
        "An appeal has already been submitted for this challan.",
      );
    return success(response, result.appeal);
  } catch (error) {
    if (error.code === "23505")
      return failure(
        response,
        409,
        "APPEAL_EXISTS",
        "An appeal has already been submitted for this challan.",
      );
    return unavailable(response, "Your appeal could not be saved.");
  }
});
router.get("/notifications", async (request, response) => {
  try {
    return paged(
      response,
      await repository.listNotifications(ownerId(request)),
      request.query,
    );
  } catch {
    return unavailable(
      response,
      "Your notifications are temporarily unavailable.",
    );
  }
});
router.patch("/notifications/:id/read", async (request, response) => {
  try {
    const item = await repository.markNotificationRead(
      ownerId(request),
      request.params.id,
    );
    return item
      ? success(response, item)
      : failure(
          response,
          404,
          "NOTIFICATION_NOT_FOUND",
          "Notification record was not found.",
        );
  } catch {
    return unavailable(response, "The notification could not be updated.");
  }
});
router.post("/notifications/read-all", async (request, response) => {
  try {
    return success(
      response,
      await repository.markAllNotificationsRead(ownerId(request)),
    );
  } catch {
    return unavailable(response, "Notifications could not be updated.");
  }
});

module.exports = { ownerRouter: router };
