const express = require("express");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const {
  authenticate,
  allowRoles,
  verifyAccount,
} = require("../auth/auth.middleware");
const repository = require("./officer.repository");

const router = express.Router();
router.use(authenticate, allowRoles("police_officer"), verifyAccount);

function parse(schema, request, response) {
  const result = schema.safeParse(request.body);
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
async function scoped(request, response) {
  try {
    const scope = await repository.findScope(request.session.userId);
    if (scope) return scope;
    failure(
      response,
      403,
      "JURISDICTION_ASSIGNMENT_REQUIRED",
      "An active operational area assignment is required.",
    );
  } catch {
    failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The officer service is temporarily unavailable.",
    );
  }
  return null;
}
const verificationSchema = z.object({
  documentId: z.string().uuid(),
  outcome: z.enum(["verified", "issue_found", "not_available"]),
  note: z.string().max(500).optional(),
});
const evidenceSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.string(),
  size: z.number().int().positive().max(repository.MAX_EVIDENCE_BYTES),
  data: z.string(),
});

router.get("/overview", async (request, response) => {
  if (!(await scoped(request, response))) return;
  try {
    return success(response, await repository.overview(request.session.userId));
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Officer overview is temporarily unavailable.",
    );
  }
});
router.get("/violations", async (request, response) => {
  if (!(await scoped(request, response))) return;
  try {
    return success(response, await repository.listViolationTypes());
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Violation types are temporarily unavailable.",
    );
  }
});
router.get("/vehicles", async (request, response) => {
  if (!(await scoped(request, response))) return;
  const registration = String(request.query.registration ?? "");
  if (registration.trim().length < 3)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Enter a valid vehicle registration number.",
    );
  try {
    const vehicle = await repository.getVehicleByRegistration(
      request.session.userId,
      registration,
    );
    return vehicle
      ? success(response, vehicle)
      : failure(
          response,
          404,
          "VEHICLE_NOT_FOUND",
          "No vehicle matches that registration number.",
        );
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Vehicle records are temporarily unavailable.",
    );
  }
});
router.get("/vehicles/:id/history", async (request, response) => {
  if (!(await scoped(request, response))) return;
  if (!z.string().uuid().safeParse(request.params.id).success)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Enter a valid vehicle ID.",
    );
  try {
    const result = await repository.vehicleHistory(
      request.session.userId,
      request.params.id,
    );
    if (!result)
      return failure(
        response,
        403,
        "JURISDICTION_ASSIGNMENT_REQUIRED",
        "An active operational area assignment is required.",
      );
    return result.error
      ? failure(response, 404, result.error, "Vehicle was not found.")
      : success(response, result);
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Vehicle history is temporarily unavailable.",
    );
  }
});
router.get("/vehicles/:id/unpaid-challans", async (request, response) => {
  if (!(await scoped(request, response))) return;
  if (!z.string().uuid().safeParse(request.params.id).success)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Enter a valid vehicle ID.",
    );
  try {
    const result = await repository.vehicleUnpaidChallans(
      request.session.userId,
      request.params.id,
    );
    return result?.error
      ? failure(response, 404, result.error, "Vehicle was not found.")
      : success(response, result);
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Unpaid challans are temporarily unavailable.",
    );
  }
});
router.get(
  "/vehicles/:id/documents/:documentId/file",
  async (request, response) => {
    if (!(await scoped(request, response))) return;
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
      const file = await repository.getVehicleDocumentFile(
        request.session.userId,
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
      return failure(
        response,
        503,
        "DATABASE_UNAVAILABLE",
        "Document file is temporarily unavailable.",
      );
    }
  },
);
router.post("/vehicles/:id/verifications", async (request, response) => {
  if (!(await scoped(request, response))) return;
  const body = parse(
    z.object({
      verifications: z
        .array(verificationSchema)
        .min(1)
        .max(10)
        .refine(
          (items) =>
            new Set(items.map((item) => item.documentId)).size === items.length,
          "Each document can be verified once per request.",
        ),
    }),
    request,
    response,
  );
  if (!body) return;
  try {
    const result = await repository.verifyDocuments(
      request.session.userId,
      request.params.id,
      body.verifications,
    );
    return result?.error
      ? failure(
          response,
          404,
          result.error,
          result.error === "DOCUMENT_NOT_FOUND"
            ? "An uploaded document for this vehicle was not found. Refresh the vehicle record."
            : "Vehicle was not found.",
        )
      : success(response, result);
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Document verification could not be saved.",
    );
  }
});
router.post("/challans", async (request, response) => {
  if (!(await scoped(request, response))) return;
  const body = parse(
    z.object({
      vehicleId: z.string().uuid(),
      violationIds: z
        .array(z.string().uuid())
        .min(1)
        .max(10)
        .refine((ids) => new Set(ids).size === ids.length),
      location: z.string().min(3).max(250),
      observations: z.string().max(1000).optional(),
      evidence: z
        .array(evidenceSchema)
        .max(repository.MAX_EVIDENCE_FILES)
        .optional(),
    }),
    request,
    response,
  );
  if (!body) return;
  if ((body.evidence ?? []).some((file) => !repository.isAllowedEvidence(file)))
    return failure(
      response,
      400,
      "INVALID_EVIDENCE",
      "Evidence must be a PDF, PNG, or JPEG file up to 15 MB.",
    );
  try {
    const result = await repository.createChallan(request.session.userId, body);
    if (!result)
      return failure(
        response,
        403,
        "JURISDICTION_ASSIGNMENT_REQUIRED",
        "An active operational area assignment is required.",
      );
    return result.error
      ? failure(
          response,
          400,
          result.error,
          "One or more selected violations are no longer available.",
        )
      : success(response.status(201), result);
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The e-challan could not be issued. Please try again.",
    );
  }
});
router.get("/challans", async (request, response) => {
  if (!(await scoped(request, response))) return;
  try {
    return success(
      response,
      await repository.listIssuedChallans(
        request.session.userId,
        String(request.query.q ?? ""),
      ),
    );
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "Issued challans are temporarily unavailable.",
    );
  }
});
module.exports = { officerRouter: router };
