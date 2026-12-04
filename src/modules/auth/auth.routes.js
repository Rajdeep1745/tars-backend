const express = require("express");
const crypto = require("crypto");
const { z } = require("zod");
const { success, failure } = require("../../shared/http");
const { makeSession, publicSession } = require("./auth.service");
const { authenticate, verifyAccount } = require("./auth.middleware");
const staffRepository = require("./staff.repository");
const ownerRepository = require("../owner/owner.repository");
const authRepository = require("./auth.repository");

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

router.post("/staff/start", async (request, response) => {
  const body = parse(
    z.object({ mobile: z.string().regex(/^\d{10}$/) }),
    request.body,
    response,
  );
  if (!body) return;
  if (process.env.NODE_ENV === "production")
    return failure(
      response,
      503,
      "OTP_UNAVAILABLE",
      "OTP delivery is not configured.",
    );
  try {
    const user = await staffRepository.findByMobile(body.mobile);
    if (!user)
      return failure(
        response,
        401,
        "IDENTITY_NOT_VERIFIED",
        "We could not verify that mobile number.",
      );
    const code = String(crypto.randomInt(100000, 1000000));
    const challenge = await authRepository.createChallenge(user, code);
    return success(response, {
      ...challenge,
      delivery: "DEVELOPMENT",
      demoCode: code,
    });
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The account service is temporarily unavailable.",
    );
  }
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
  if (process.env.NODE_ENV === "production")
    return failure(
      response,
      503,
      "OTP_UNAVAILABLE",
      "OTP delivery is not configured.",
    );
  try {
    const verifiedOwner = await ownerRepository.findOwnerByIdentity(
      body.mobile,
      body.licenceNumber,
    );
    if (!verifiedOwner)
      return failure(
        response,
        401,
        "IDENTITY_NOT_VERIFIED",
        "We could not verify those details. Please check them and try again.",
      );
    const code = String(crypto.randomInt(100000, 1000000));
    const challenge = await authRepository.createChallenge(verifiedOwner, code);
    return success(response, {
      ...challenge,
      delivery: "DEVELOPMENT",
      demoCode: code,
    });
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The owner account service is temporarily unavailable.",
    );
  }
});

const ownerSignupSchema = z.object({
  name: z.string().trim().min(2).max(100),
  mobile: z.string().regex(/^\d{10}$/),
  licenceNumber: z
    .string()
    .trim()
    .min(5)
    .max(40)
    .regex(/^[A-Za-z0-9 -]+$/),
});

router.post("/owner/signup/start", async (request, response) => {
  const body = parse(ownerSignupSchema, request.body, response);
  if (!body) return;
  if (process.env.NODE_ENV === "production")
    return failure(
      response,
      503,
      "OTP_UNAVAILABLE",
      "OTP delivery is not configured.",
    );
  try {
    const existing = await ownerRepository.ownerIdentityExists(
      body.mobile,
      body.licenceNumber,
    );
    if (existing.mobile || existing.licence)
      return failure(
        response,
        409,
        "OWNER_EXISTS",
        "An account already uses that mobile number or driving licence.",
      );
    const code = String(crypto.randomInt(100000, 1000000));
    const challenge = authRepository.createRegistrationChallenge(
      body.name,
      body.mobile,
      body.licenceNumber,
      code,
    );
    return success(response, {
      ...challenge,
      delivery: "DEVELOPMENT",
      demoCode: code,
    });
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The owner account service is temporarily unavailable.",
    );
  }
});

router.post("/owner/signup/verify-otp", async (request, response) => {
  const body = parse(
    z.object({
      challengeId: z.string().min(32).max(2048),
      otp: z.string().regex(/^\d{6}$/),
    }),
    request.body,
    response,
  );
  if (!body) return;
  const identity = authRepository.verifyRegistrationChallenge(
    body.challengeId,
    body.otp,
  );
  if (!identity)
    return failure(
      response,
      401,
      "OTP_INVALID",
      "That code is invalid or has expired. Please request a new code.",
    );
  try {
    const result = await ownerRepository.registerOwner(
      identity.name,
      identity.mobile,
      identity.licenceNumber,
    );
    if (result.error)
      return failure(
        response,
        409,
        result.error,
        "An account already uses those details.",
      );
    const user = result.user;
    const token = makeSession({
      userId: user.id,
      name: user.name,
      role: user.role,
      area: null,
      kind: "owner",
    });
    response.cookie("tars_session", token, cookieOptions);
    return success(response.status(201), {
      user,
      redirectTo: "/owner/overview",
    });
  } catch (error) {
    if (error.code === "23505")
      return failure(
        response,
        409,
        "OWNER_EXISTS",
        "An account already uses those details.",
      );
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The owner account could not be created.",
    );
  }
});

async function verifyOtp(request, response, expectedKind) {
  const body = parse(
    z.object({
      challengeId: z.string().min(32).max(2048),
      otp: z.string().regex(/^\d{6}$/),
    }),
    request.body,
    response,
  );
  if (!body) return;
  let result;
  try {
    result = await authRepository.verifyChallenge(body.challengeId, body.otp);
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The verification service is temporarily unavailable.",
    );
  }
  if (result.error)
    return failure(
      response,
      401,
      result.error,
      "That code is invalid or has expired. Please request a new code.",
    );
  const user = result.user;
  if ((user.role === "vehicle_owner") !== (expectedKind === "owner"))
    return failure(
      response,
      401,
      "OTP_INVALID",
      "That code is invalid for this sign-in page.",
    );
  const token = makeSession({
    userId: user.id,
    name: user.name,
    role: user.role,
    area: user.area,
    kind: expectedKind,
  });
  response.cookie("tars_session", token, cookieOptions);
  return success(response, {
    user: {
      id: user.id,
      name: user.name,
      mobile: user.mobile,
      role: user.role,
    },
    redirectTo:
      user.role === "vehicle_owner"
        ? "/owner/overview"
        : user.role === "system_admin"
          ? "/admin/overview"
          : user.role === "area_manager"
            ? "/manager/overview"
            : "/officer/overview",
  });
}

router.post("/owner/verify-otp", (request, response) =>
  verifyOtp(request, response, "owner"),
);
router.post("/staff/verify-otp", (request, response) =>
  verifyOtp(request, response, "staff"),
);

router.get("/session", authenticate, verifyAccount, (request, response) =>
  success(response, publicSession(request.session)),
);
router.post("/logout", (_request, response) => {
  response.clearCookie("tars_session", { path: "/" });
  return success(response, { loggedOut: true });
});

module.exports = { authRouter: router };
