const crypto = require("crypto");

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const SESSION_ISSUER = "tars-api";
const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return `${salt}:${crypto.scryptSync(String(password), salt, 64).toString("hex")}`;
}
function passwordMatchesHash(password, storedHash) {
  const [salt, hash] = String(storedHash || "").split(":");
  if (!salt || !hash) return false;
  return safeEqual(
    crypto.scryptSync(String(password), salt, 64).toString("hex"),
    hash,
  );
}
const staffUsers = [
  {
    id: "usr-admin-001",
    name: "Ananya Rao",
    email: "admin@tars.local",
    role: "system_admin",
    area: "All configured areas",
    isActive: true,
    passwordHash: hashPassword("Tars@2026"),
  },
  {
    id: "usr-manager-001",
    name: "Vikram Menon",
    email: "manager@tars.local",
    role: "area_manager",
    area: "Bengaluru Central",
    isActive: true,
    passwordHash: hashPassword("Tars@2026"),
  },
  {
    id: "usr-officer-001",
    name: "Inspector Arjun Shah",
    email: "officer@tars.local",
    role: "police_officer",
    area: "Bengaluru Central",
    isActive: true,
    passwordHash: hashPassword("Tars@2026"),
  },
];

const owner = {
  id: "own-001",
  name: "Priya Nair",
  mobile: "9876543210",
  licence: "KA01 20210001234",
  vehicles: [
    {
      id: "veh-001",
      registration: "KA01AB1234",
      make: "Tata Nexon",
      status: "No outstanding challans",
    },
    {
      id: "veh-002",
      registration: "KA03CD5678",
      make: "Honda City",
      status: "1 payment pending",
    },
  ],
};

const otpChallenges = new Map();

function hashOtp(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}
function normalise(value) {
  return String(value || "")
    .replace(/\s/g, "")
    .toUpperCase();
}
function safeEqual(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function passwordMatches(password) {
  return passwordMatchesHash(password, staffUsers[0].passwordHash);
}
function findStaffUser(email) {
  return staffUsers.find(
    (item) => item.email.toLowerCase() === String(email).toLowerCase(),
  );
}
function verifyStaffCredentials(email, password, requiredRole) {
  const user = findStaffUser(email);
  if (
    !user ||
    user.isActive === false ||
    (requiredRole && user.role !== requiredRole) ||
    !passwordMatchesHash(password, user.passwordHash)
  )
    return null;
  if (
    user.role === "area_manager" &&
    (!user.area || user.area === "Unassigned")
  )
    return null;
  return user;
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
function createToken(identity) {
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
  const expected = sign(signingInput);
  if (!safeEqual(signature, expected)) return null;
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
/*
 * The browser cookie remains HttpOnly. Its value is now a standard signed JWT,
 * while this function preserves the application session shape for callers.
 */
function makeSession(identity) {
  return createToken(identity);
}
/*
function legacyCreateToken(session) {
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  const signature = crypto
    .createHmac(
      "sha256",
      process.env.SESSION_SECRET || "development-only-secret-change-me",
    )
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}
function legacyVerifyToken(token) {
  if (!token || !token.includes(".")) return null;
  const [payload, signature] = token.split(".");
  const expected = crypto
    .createHmac(
      "sha256",
      process.env.SESSION_SECRET || "development-only-secret-change-me",
    )
    .update(payload)
    .digest("base64url");
  if (!safeEqual(signature, expected)) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString());
    return session.expiresAt > Date.now() ? session : null;
  } catch {
    return null;
  }
}
*/
function publicSession(session) {
  const { expiresAt, ...identity } = session;
  return { ...identity, expiresAt: new Date(expiresAt).toISOString() };
}
function startOwnerChallenge(input, verifiedOwner = owner) {
  const matches =
    verifiedOwner &&
    input.mobile === verifiedOwner.mobile &&
    normalise(input.licenceNumber) === normalise(verifiedOwner.licence);
  if (!matches) return null;
  const challengeId = crypto.randomUUID();
  const code = "482913";
  otpChallenges.set(challengeId, {
    owner: verifiedOwner,
    codeHash: hashOtp(code),
    expiresAt: Date.now() + OTP_TTL_MS,
    attemptsLeft: MAX_OTP_ATTEMPTS,
  });
  return {
    challengeId,
    expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    attemptsLeft: MAX_OTP_ATTEMPTS,
  };
}
function verifyOwnerChallenge(challengeId, otp) {
  const challenge = otpChallenges.get(challengeId);
  if (
    !challenge ||
    challenge.expiresAt < Date.now() ||
    challenge.attemptsLeft < 1
  )
    return { error: "OTP_INVALID" };
  if (!safeEqual(hashOtp(otp), challenge.codeHash)) {
    challenge.attemptsLeft -= 1;
    return { error: "OTP_INVALID", attemptsLeft: challenge.attemptsLeft };
  }
  otpChallenges.delete(challengeId);
  return { owner: challenge.owner };
}

module.exports = {
  staffUsers,
  owner,
  hashPassword,
  passwordMatches,
  passwordMatchesHash,
  findStaffUser,
  verifyStaffCredentials,
  makeSession,
  verifyToken,
  publicSession,
  startOwnerChallenge,
  verifyOwnerChallenge,
};
