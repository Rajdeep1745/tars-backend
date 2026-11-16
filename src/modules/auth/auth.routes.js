const express = require("express");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const {
  owner,
  verifyStaffCredentials,
  makeSession,
  publicSession,
  startOwnerChallenge,
  verifyOwnerChallenge,
} = require("./auth.service");
const { authenticate } = require("./auth.middleware");
const staffRepository = require("./staff.repository");
const ownerRepository = require("../owner/owner.repository");
const admin = require("../administration/administration.service");

const router = express.Router();
const cookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  maxAge: 8 * 60 * 60 * 1000,
  path: "/",
};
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

router.post("/staff/login", async (request, response) => {
  const body = parse(
    z.object({ email: z.string().email(), password: z.string().min(8) }),
    request.body,
    response,
  );
  if (!body) return;
  let user;
  try {
    user = staffRepository.isDatabaseConfigured()
      ? await staffRepository.authenticate(body.email, body.password)
      : verifyStaffCredentials(body.email, body.password);
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The account service is temporarily unavailable. Please try again.",
    );
  }
  if (!user)
    return failure(
      response,
      401,
      "INVALID_CREDENTIALS",
      "The email or password is incorrect.",
    );
  if (staffRepository.isDatabaseConfigured() && user.role === "area_manager")
    admin.hydrateManager(user);
  const token = makeSession({
    userId: user.id,
    name: user.name,
    role: user.role,
    area: user.area,
    kind: "staff",
  });
  response.cookie("tars_session", token, cookieOptions);
  return success(response, {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      area: user.area,
    },
    redirectTo:
      user.role === "system_admin"
        ? "/admin"
        : user.role === "area_manager"
          ? "/manager"
          : "/officer",
  });
});

router.post("/owner/start", async (request, response) => {
  const body = parse(
    z.object({
      mobile: z.string().regex(/^\d{10}$/),
      licenceNumber: z.string().min(5),
    }),
    request.body,
    response,
  );
  if (!body) return;
  let verifiedOwner = owner;
  if (ownerRepository.isDatabaseConfigured()) {
    try {
      verifiedOwner = await ownerRepository.findOwnerByIdentity(
        body.mobile,
        body.licenceNumber,
      );
    } catch {
      return failure(
        response,
        503,
        "DATABASE_UNAVAILABLE",
        "The owner account service is temporarily unavailable.",
      );
    }
  }
  const challenge = startOwnerChallenge(body, verifiedOwner);
  if (!challenge)
    return failure(
      response,
      401,
      "IDENTITY_NOT_VERIFIED",
      "We could not verify those details. Please check them and try again.",
    );
  return success(response, {
    ...challenge,
    delivery: "SMS",
    demoCode: process.env.NODE_ENV !== "production" ? "482913" : undefined,
  });
});

router.post("/owner/verify-otp", (request, response) => {
  const body = parse(
    z.object({
      challengeId: z.string().uuid(),
      otp: z.string().regex(/^\d{6}$/),
    }),
    request.body,
    response,
  );
  if (!body) return;
  const result = verifyOwnerChallenge(body.challengeId, body.otp);
  if (result.error)
    return failure(
      response,
      401,
      result.error,
      "That code is invalid or has expired. Please request a new code.",
      result.attemptsLeft === undefined
        ? undefined
        : { attemptsLeft: [String(result.attemptsLeft)] },
    );
  const verifiedOwner = result.owner;
  const token = makeSession({
    userId: verifiedOwner.id,
    name: verifiedOwner.name,
    role: "vehicle_owner",
    kind: "owner",
  });
  response.cookie("tars_session", token, cookieOptions);
  return success(response, {
    user: {
      id: verifiedOwner.id,
      name: verifiedOwner.name,
      role: "vehicle_owner",
    },
    redirectTo: "/owner/vehicles",
  });
});

router.get("/session", authenticate, (request, response) =>
  success(response, publicSession(request.session)),
);
router.post("/logout", (_request, response) => {
  response.clearCookie("tars_session", { path: "/" });
  return success(response, { loggedOut: true });
});

module.exports = { authRouter: router };
