const express = require("express");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const {
  authenticate,
  allowRoles,
  verifyAccount,
} = require("../auth/auth.middleware");
const repository = require("./owner.repository");
const documents = require("./owner.documents.repository");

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
const documentFileSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(["application/pdf", "image/png", "image/jpeg"]),
  size: z.number().int().positive().max(documents.MAX_DOCUMENT_BYTES),
  data: z
    .string()
    .min(4)
    .max(Math.ceil((documents.MAX_DOCUMENT_BYTES * 4) / 3) + 4),
});
const documentSchema = z
  .object({
    type: z.enum([
      "driving_licence",
      "pollution_certificate",
      "registration_certificate",
      "insurance",
      "other",
    ]),
    customName: z.string().trim().min(2).max(80).optional(),
    number: z.string().trim().min(2).max(100),
    validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    file: documentFileSchema.optional(),
  })
  .superRefine((value, context) => {
    if (value.type === "other" && !value.customName)
      context.addIssue({
        code: "custom",
        path: ["customName"],
        message: "Enter the document name.",
      });
    if (value.type !== "other" && value.customName)
      context.addIssue({
        code: "custom",
        path: ["customName"],
        message: "Only Other documents need a custom name.",
      });
    if (
      Number.isNaN(Date.parse(value.validUntil)) ||
      new Date(value.validUntil).toISOString().slice(0, 10) !== value.validUntil
    )
      context.addIssue({
        code: "custom",
        path: ["validUntil"],
        message: "Enter a valid expiration date.",
      });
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
router.post("/vehicles", async (request, response) => {
  const parsed = z
    .object({
      registration: z
        .string()
        .trim()
        .min(4)
        .max(20)
        .regex(/^[A-Za-z0-9 -]+$/)
        .refine((value) => value.replace(/[ -]/g, "").length >= 4),
      make: z.string().trim().min(2).max(80),
      model: z.string().trim().min(1).max(80),
      documents: z.array(documentSchema).max(10).default([]),
    })
    .superRefine((value, context) => {
      const totalBytes = value.documents.reduce(
        (sum, item) => sum + (item.file?.size ?? 0),
        0,
      );
      if (totalBytes > 17 * 1024 * 1024)
        context.addIssue({
          code: "custom",
          path: ["documents"],
          message: "Upload up to 17 MB of documents with a new vehicle.",
        });
    })
    .safeParse(request.body);
  if (!parsed.success) return invalid(response, parsed);
  if (
    parsed.data.documents.some(
      (item) =>
        item.type === "driving_licence" ||
        !item.file ||
        !documents.isAllowedDocumentFile(item.file),
    )
  )
    return failure(
      response,
      400,
      "INVALID_DOCUMENT_FILE",
      "Optional vehicle documents must include a valid PDF, PNG, or JPEG file.",
    );
  try {
    const result = await documents.createVehicle(ownerId(request), {
      ...parsed.data,
      registration: parsed.data.registration.replace(/[ -]/g, "").toUpperCase(),
    });
    return success(response.status(201), result);
  } catch (error) {
    if (error.code === "23505" || error.code === "DOCUMENT_EXISTS")
      return failure(
        response,
        409,
        "VEHICLE_EXISTS",
        "That registration or vehicle document already exists.",
      );
    return unavailable(response, "Vehicle could not be added.");
  }
});
router.get("/vehicles/:id/documents", async (request, response) => {
  if (!z.string().uuid().safeParse(request.params.id).success)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Enter a valid vehicle ID.",
    );
  try {
    const items = await documents.listDocuments(
      ownerId(request),
      request.params.id,
    );
    return items
      ? success(response, items)
      : failure(
          response,
          404,
          "VEHICLE_NOT_FOUND",
          "Vehicle record was not found.",
        );
  } catch {
    return unavailable(response, "Documents are temporarily unavailable.");
  }
});
async function writeDocument(request, response) {
  if (
    !z.string().uuid().safeParse(request.params.id).success ||
    (request.params.documentId &&
      !z.string().uuid().safeParse(request.params.documentId).success)
  )
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Enter a valid record ID.",
    );
  const parsed = documentSchema.safeParse(request.body);
  if (!parsed.success) return invalid(response, parsed);
  if (!request.params.documentId && !parsed.data.file)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Choose a document file.",
    );
  if (parsed.data.file && !documents.isAllowedDocumentFile(parsed.data.file))
    return failure(
      response,
      400,
      "INVALID_DOCUMENT_FILE",
      "Upload a PDF, PNG, or JPEG file up to 5 MB.",
    );
  try {
    const result = await documents.saveDocument(
      ownerId(request),
      request.params.id,
      parsed.data,
      request.params.documentId,
    );
    return result.error
      ? failure(
          response,
          ["DOCUMENT_EXISTS", "LICENCE_MISMATCH"].includes(result.error)
            ? 409
            : 404,
          result.error,
          result.error === "DOCUMENT_EXISTS"
            ? "This document already exists. Update it instead."
            : result.error === "LICENCE_MISMATCH"
              ? "Use the driving licence number registered to this owner account."
              : "Document or vehicle was not found.",
        )
      : success(
          request.params.documentId ? response : response.status(201),
          result,
        );
  } catch (error) {
    if (error.code === "23505")
      return failure(
        response,
        409,
        "DOCUMENT_EXISTS",
        "A document with this number or name already exists.",
      );
    return unavailable(response, "Document could not be saved.");
  }
}
router.post("/vehicles/:id/documents", writeDocument);
router.put("/vehicles/:id/documents/:documentId", writeDocument);
router.get(
  "/vehicles/:id/documents/:documentId/file",
  async (request, response) => {
    if (
      !z.string().uuid().safeParse(request.params.id).success ||
      !z.string().uuid().safeParse(request.params.documentId).success
    )
      return failure(
        response,
        400,
        "VALIDATION_ERROR",
        "Enter a valid record ID.",
      );
    try {
      const file = await documents.getDocumentFile(
        ownerId(request),
        request.params.id,
        request.params.documentId,
      );
      if (!file)
        return failure(
          response,
          404,
          "DOCUMENT_NOT_FOUND",
          "Document was not found.",
        );
      response.setHeader("Content-Type", file.type);
      response.setHeader(
        "Content-Disposition",
        `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      );
      response.setHeader("Cache-Control", "private, no-store");
      return response.send(file.content);
    } catch {
      return unavailable(response, "Document file is temporarily unavailable.");
    }
  },
);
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
router.post("/challans/:id/simulated-payment", async (request, response) => {
  if (process.env.NODE_ENV === "production")
    return failure(
      response,
      503,
      "PAYMENT_UNAVAILABLE",
      "Demo payments are unavailable in production.",
    );
  if (!z.string().uuid().safeParse(request.params.id).success)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Enter a valid challan ID.",
    );
  try {
    const result = await repository.completeSimulatedPayment(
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
    return success(response, result);
  } catch {
    return unavailable(response, "The demo payment could not be recorded.");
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
