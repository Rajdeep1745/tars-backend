const crypto = require("crypto");

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return `${salt}:${crypto.scryptSync(String(password), salt, 64).toString("hex")}`;
}
function passwordMatchesHash(password, storedHash) {
  const [salt, hash] = String(storedHash || "").split(":");
  if (!salt || !hash) return false;
  return safeEqual(crypto.scryptSync(String(password), salt, 64).toString("hex"), hash);
}
const staffUsers = [
  { id: "usr-admin-001", name: "Ananya Rao", email: "admin@tars.local", role: "system_admin", area: "All configured areas", isActive: true, passwordHash: hashPassword("Tars@2026") },
  { id: "usr-manager-001", name: "Vikram Menon", email: "manager@tars.local", role: "area_manager", area: "Bengaluru Central", isActive: true, passwordHash: hashPassword("Tars@2026") },
  { id: "usr-officer-001", name: "Inspector Arjun Shah", email: "officer@tars.local", role: "police_officer", area: "Bengaluru Central", isActive: true, passwordHash: hashPassword("Tars@2026") },
];

const owner = {
  id: "own-001",
  name: "Priya Nair",
  mobile: "9876543210",
  licence: "KA01 20210001234",
  vehicles: [
    { id: "veh-001", registration: "KA01AB1234", make: "Tata Nexon", status: "No outstanding challans" },
    { id: "veh-002", registration: "KA03CD5678", make: "Honda City", status: "1 payment pending" },
  ],
};

const otpChallenges = new Map();

function hashOtp(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function normalise(value) { return String(value || "").replace(/\s/g, "").toUpperCase(); }
function safeEqual(left, right) {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function passwordMatches(password) {
  return passwordMatchesHash(password, staffUsers[0].passwordHash);
}
function findStaffUser(email) { return staffUsers.find((item) => item.email.toLowerCase() === String(email).toLowerCase()); }
function verifyStaffCredentials(email, password, requiredRole) {
  const user = findStaffUser(email);
  if (!user || user.isActive === false || (requiredRole && user.role !== requiredRole) || !passwordMatchesHash(password, user.passwordHash)) return null;
  if (user.role === "area_manager" && (!user.area || user.area === "Unassigned")) return null;
  return user;
}
function createToken(session) {
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  const signature = crypto.createHmac("sha256", process.env.SESSION_SECRET || "development-only-secret-change-me").update(payload).digest("base64url");
  return `${payload}.${signature}`;
}
function verifyToken(token) {
  if (!token || !token.includes(".")) return null;
  const [payload, signature] = token.split(".");
  const expected = crypto.createHmac("sha256", process.env.SESSION_SECRET || "development-only-secret-change-me").update(payload).digest("base64url");
  if (!safeEqual(signature, expected)) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString());
    return session.expiresAt > Date.now() ? session : null;
  } catch { return null; }
}
function makeSession(identity) {
  return createToken({ ...identity, expiresAt: Date.now() + SESSION_TTL_MS });
}
function publicSession(session) {
  const { expiresAt, ...identity } = session;
  return { ...identity, expiresAt: new Date(expiresAt).toISOString() };
}
function startOwnerChallenge(input) {
  const matches = input.mobile === owner.mobile && normalise(input.licenceNumber) === normalise(owner.licence) && owner.vehicles.some((vehicle) => normalise(vehicle.registration) === normalise(input.vehicleRegistration));
  if (!matches) return null;
  const challengeId = crypto.randomUUID();
  const code = "482913";
  otpChallenges.set(challengeId, { ownerId: owner.id, codeHash: hashOtp(code), expiresAt: Date.now() + OTP_TTL_MS, attemptsLeft: MAX_OTP_ATTEMPTS });
  return { challengeId, expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(), attemptsLeft: MAX_OTP_ATTEMPTS };
}
function verifyOwnerChallenge(challengeId, otp) {
  const challenge = otpChallenges.get(challengeId);
  if (!challenge || challenge.expiresAt < Date.now() || challenge.attemptsLeft < 1) return { error: "OTP_INVALID" };
  if (!safeEqual(hashOtp(otp), challenge.codeHash)) {
    challenge.attemptsLeft -= 1;
    return { error: "OTP_INVALID", attemptsLeft: challenge.attemptsLeft };
  }
  otpChallenges.delete(challengeId);
  return { owner };
}

module.exports = { staffUsers, owner, hashPassword, passwordMatches, passwordMatchesHash, findStaffUser, verifyStaffCredentials, makeSession, verifyToken, publicSession, startOwnerChallenge, verifyOwnerChallenge };
