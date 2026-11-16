const crypto = require("crypto");

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const SESSION_ISSUER = "tars-api";
const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

function hashOtp(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sessionSecret() {
  return process.env.SESSION_SECRET || "development-only-secret-change-me";
}

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function sign(value) {
  return crypto
    .createHmac("sha256", sessionSecret())
    .update(value)
    .digest("base64url");
}

function makeSession(identity) {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({
    ...identity,
    sub: identity.userId,
    iss: SESSION_ISSUER,
    iat: now,
    exp: now + SESSION_TTL_MS / 1000,
  });
  const signingInput = `${header}.${payload}`;
  return `${signingInput}.${sign(signingInput)}`;
}

function verifyToken(token) {
  if (!token) return null;
  const [header, payload, signature, ...rest] = token.split(".");
  if (!header || !payload || !signature || rest.length) return null;
  const signingInput = `${header}.${payload}`;
  if (!safeEqual(signature, sign(signingInput))) return null;
  try {
    const parsedHeader = JSON.parse(
      Buffer.from(header, "base64url").toString(),
    );
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (
      parsedHeader.alg !== "HS256" ||
      parsedHeader.typ !== "JWT" ||
      claims.iss !== SESSION_ISSUER ||
      typeof claims.sub !== "string" ||
      typeof claims.exp !== "number" ||
      claims.exp <= Math.floor(Date.now() / 1000)
    )
      return null;
    const { sub, exp, ...session } = claims;
    return { ...session, userId: sub, expiresAt: exp * 1000 };
  } catch {
    return null;
  }
}

function publicSession(session) {
  const { expiresAt, ...identity } = session;
  return { ...identity, expiresAt: new Date(expiresAt).toISOString() };
}

module.exports = {
  OTP_TTL_MS,
  MAX_OTP_ATTEMPTS,
  hashOtp,
  safeEqual,
  makeSession,
  verifyToken,
  publicSession,
};
