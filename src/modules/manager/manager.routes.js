const express = require("express");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const {
  authenticate,
  allowRoles,
  verifyAccount,
} = require("../auth/auth.middleware");
const repository = require("./manager.repository");
const ownerRepository = require("../owner/owner.repository");

const router = express.Router();
router.use(authenticate, allowRoles("area_manager"), verifyAccount);
const assignmentDate = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
});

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

function unavailable(
  response,
  message = "The manager database is temporarily unavailable.",
) {
  return failure(response, 503, "DATABASE_UNAVAILABLE", message);
}

async function requireScope(request, response) {
  try {
    const area = await repository.findScope(request.session.userId);
    if (area) return area;
    failure(
      response,
      403,
      "JURISDICTION_ASSIGNMENT_REQUIRED",
      "An active jurisdiction assignment is required.",
    );
  } catch {
    unavailable(
      response,
      "The jurisdiction service is temporarily unavailable.",
    );
  }
  return null;
}

router.get("/overview", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  try {
    return success(response, await repository.overview(request.session.userId));
  } catch {
    return unavailable(response);
  }
});
router.get("/officers", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  try {
    return success(
      response,
      await repository.listOfficers(
        request.session.userId,
        String(request.query.q ?? ""),
      ),
    );
  } catch {
    return unavailable(response);
  }
});
router.get("/assignable-officers", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  try {
    return success(
      response,
      await repository.listAssignableOfficers(request.session.userId),
    );
  } catch {
    return unavailable(response);
  }
});
router.post("/officers", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  const body = parse(
    z.object({
      name: z.string().min(3),
      mobile: z.string().regex(/^\d{10}$/),
      activeFrom: assignmentDate,
    }),
    request,
    response,
  );
  if (!body) return;
  try {
    const officer = await repository.createOfficer(
      body,
      request.session.userId,
    );
    return officer
      ? success(response.status(201), officer)
      : failure(
          response,
          403,
          "OFFICER_PROVISIONING_DENIED",
          "The area is outside your jurisdiction.",
        );
  } catch (error) {
    return error.code === "23505"
      ? failure(
          response,
          409,
          "MOBILE_EXISTS",
          "An account already uses that mobile number.",
        )
      : unavailable(response);
  }
});
router.patch("/officers/:id", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  const body = parse(
    z.object({
      name: z.string().min(3),
      mobile: z
        .string()
        .regex(/^\d{10}$/)
        .optional(),
      activeFrom: assignmentDate.optional(),
    }),
    request,
    response,
  );
  if (!body) return;
  try {
    const officer = await repository.updateOfficer(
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
  } catch (error) {
    return error.code === "23505"
      ? failure(
          response,
          409,
          "MOBILE_EXISTS",
          "An account already uses that mobile number.",
        )
      : unavailable(response);
  }
});
router.patch("/officers/:id/status", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  const body = parse(z.object({ enabled: z.boolean() }), request, response);
  if (!body) return;
  try {
    const officer = await repository.setOfficerEnabled(
      request.params.id,
      body.enabled,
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
  } catch {
    return unavailable(response);
  }
});
router.delete("/officers/:id/assignment", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  try {
    const removed = await repository.removeOfficerAssignment(
      request.params.id,
      request.session.userId,
    );
    return removed
      ? success(response, { removed: true })
      : failure(
          response,
          404,
          "OFFICER_NOT_FOUND",
          "Officer is outside your jurisdiction.",
        );
  } catch {
    return unavailable(response);
  }
});
router.get("/assignments", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  try {
    return success(
      response,
      await repository.listAssignments(request.session.userId),
    );
  } catch {
    return unavailable(response);
  }
});
router.post("/assignments", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  const body = parse(
    z.object({
      officerId: z.string().uuid(),
      areaId: z.string().uuid().optional(),
      activeFrom: assignmentDate,
    }),
    request,
    response,
  );
  if (!body) return;
  try {
    const assignment = await repository.assignOfficer(
      body,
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
  } catch {
    return unavailable(response);
  }
});
router.patch("/assignments/:officerId", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  const body = parse(
    z.object({ activeFrom: assignmentDate }),
    request,
    response,
  );
  if (!body) return;
  try {
    const assignment = await repository.updateAssignmentDate(
      request.params.officerId,
      body.activeFrom,
      request.session.userId,
    );
    return assignment
      ? success(response, assignment)
      : failure(
          response,
          404,
          "ASSIGNMENT_NOT_FOUND",
          "Officer assignment was not found in your area.",
        );
  } catch {
    return unavailable(response);
  }
});
router.get("/reports", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  try {
    return success(
      response,
      await repository.reports(
        request.session.userId,
        request.query.paymentStatus,
      ),
    );
  } catch {
    return unavailable(response);
  }
});
router.get("/challans", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  const result = z
    .object({
      q: z.string().max(100).default(""),
      officerId: z.string().uuid().optional(),
      paymentStatus: z
        .enum(["paid", "unpaid", "awaiting_confirmation"])
        .optional(),
      from: assignmentDate.optional(),
      to: assignmentDate.optional(),
      page: z.coerce.number().int().min(1).default(1),
    })
    .safeParse(request.query);
  if (!result.success)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Invalid challan filters.",
    );
  if (result.data.from && result.data.to && result.data.from > result.data.to)
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "The start date must be before the end date.",
    );
  try {
    return success(
      response,
      await repository.listChallans(request.session.userId, result.data),
    );
  } catch {
    return unavailable(response);
  }
});

router.get("/activity", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  const result = z.coerce
    .number()
    .int()
    .min(1)
    .safeParse(request.query.page ?? 1);
  if (!result.success)
    return failure(response, 400, "VALIDATION_ERROR", "Invalid activity page.");
  try {
    return success(
      response,
      await repository.listAreaActivity(request.session.userId, result.data),
    );
  } catch {
    return unavailable(response);
  }
});
router.get("/appeals", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  try {
    return success(
      response,
      await ownerRepository.listManagerAppeals(request.session.userId),
    );
  } catch {
    return unavailable(response, "Appeals are temporarily unavailable.");
  }
});
router.get(
  "/appeals/:appealId/evidence/:evidenceId",
  async (request, response) => {
    if (!(await requireScope(request, response))) return;
    try {
      const evidence = await ownerRepository.getManagerAppealEvidence(
        request.session.userId,
        request.params.appealId,
        request.params.evidenceId,
      );
      if (!evidence || !evidence.content)
        return failure(
          response,
          404,
          "EVIDENCE_NOT_FOUND",
          "Evidence is unavailable in your jurisdiction.",
        );
      response.setHeader("Content-Type", evidence.type);
      const safeFileName = String(evidence.name).replace(/[\r\n"]/g, "");
      response.setHeader(
        "Content-Disposition",
        `inline; filename="${safeFileName}"`,
      );
      response.setHeader("X-Content-Type-Options", "nosniff");
      return response.send(evidence.content);
    } catch {
      return unavailable(response, "Evidence is temporarily unavailable.");
    }
  },
);
router.patch("/appeals/:id/status", async (request, response) => {
  if (!(await requireScope(request, response))) return;
  const body = parse(
    z
      .object({
        status: z.enum(["under_review", "approved", "rejected"]),
        note: z.string().trim().max(1000).optional().default(""),
      })
      .superRefine((value, context) => {
        if (value.status === "rejected" && value.note.length < 5) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["note"],
            message: "Explain the rejection in at least 5 characters.",
          });
        }
      }),
    request,
    response,
  );
  if (!body) return;
  try {
    const result = await ownerRepository.updateManagerAppeal(
      request.session.userId,
      request.params.id,
      body,
    );
    return result
      ? success(response, result)
      : failure(
          response,
          404,
          "APPEAL_NOT_FOUND",
          "Appeal is outside your jurisdiction.",
        );
  } catch {
    return unavailable(response, "The appeal decision could not be saved.");
  }
});

module.exports = { managerRouter: router };
