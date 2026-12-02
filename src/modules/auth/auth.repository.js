const crypto = require("crypto");
const { requireDatabase } = require("../../shared/db");
const { OTP_TTL_MS, safeEqual } = require("./auth.service");

function challengeKey() {
  return crypto
    .createHash("sha256")
    .update(
      `${process.env.SESSION_SECRET || "development-only-secret-change-me"}:otp`,
    )
    .digest();
}

function encryptChallenge(payload, code) {
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", challengeKey(), iv);
  const contents = JSON.stringify({
    ...payload,
    code,
    expiresAt: expiresAt.getTime(),
  });
  const encrypted = Buffer.concat([
    cipher.update(contents, "utf8"),
    cipher.final(),
  ]);
  const challengeId = Buffer.concat([
    iv,
    cipher.getAuthTag(),
    encrypted,
  ]).toString("base64url");

  return { challengeId, expiresAt: expiresAt.toISOString() };
}

function createChallenge(user, code) {
  return encryptChallenge({ userId: user.id }, code);
}

function createRegistrationChallenge(name, mobile, licenceNumber, code) {
  return encryptChallenge(
    { name, mobile, licenceNumber, kind: "owner_signup" },
    code,
  );
}

function readChallenge(challengeId) {
  try {
    const token = Buffer.from(challengeId, "base64url");
    if (token.length < 29) return null;
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      challengeKey(),
      token.subarray(0, 12),
    );
    decipher.setAuthTag(token.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        decipher.update(token.subarray(28)),
        decipher.final(),
      ]).toString("utf8"),
    );
  } catch {
    return null;
  }
}

async function verifyChallenge(challengeId, otp) {
  const challenge = readChallenge(challengeId);
  if (
    !challenge ||
    typeof challenge.userId !== "string" ||
    typeof challenge.code !== "string" ||
    typeof challenge.expiresAt !== "number" ||
    challenge.expiresAt <= Date.now() ||
    !safeEqual(challenge.code, otp)
  ) {
    return { error: "OTP_INVALID" };
  }

  const { rows } = await requireDatabase().query(
    `SELECT users.id AS "userId", users.mobile, users.display_name AS name, users.role,
            COALESCE(area.name, officer_area.name) AS area
       FROM users
       LEFT JOIN LATERAL (
         SELECT a.name FROM area_manager_assignments assignment
         JOIN areas a ON a.id=assignment.area_id AND a.is_active
         WHERE assignment.manager_id=users.id AND assignment.active_from <= CURRENT_DATE
         LIMIT 1
       ) area ON true
       LEFT JOIN LATERAL (
         SELECT a.name FROM officer_area_assignments assignment
         JOIN area_manager_assignments ma ON ma.manager_id=assignment.manager_id AND ma.active_from <= CURRENT_DATE
         JOIN areas a ON a.id=ma.area_id AND a.is_active
         WHERE assignment.officer_id=users.id AND assignment.active_from <= CURRENT_DATE
         LIMIT 1
       ) officer_area ON true
      WHERE users.id=$1 AND (users.role <> 'police_officer' OR users.officer_enabled)`,
    [challenge.userId],
  );
  const user = rows[0];
  if (
    !user ||
    (["area_manager", "police_officer"].includes(user.role) && !user.area)
  )
    return { error: "OTP_INVALID" };

  return {
    user: {
      id: user.userId,
      name: user.name,
      mobile: user.mobile,
      role: user.role,
      area: user.area,
    },
  };
}

function verifyRegistrationChallenge(challengeId, otp) {
  const challenge = readChallenge(challengeId);
  if (
    !challenge ||
    challenge.kind !== "owner_signup" ||
    typeof challenge.name !== "string" ||
    typeof challenge.mobile !== "string" ||
    typeof challenge.licenceNumber !== "string" ||
    typeof challenge.code !== "string" ||
    typeof challenge.expiresAt !== "number" ||
    challenge.expiresAt <= Date.now() ||
    !safeEqual(challenge.code, otp)
  )
    return null;
  return {
    name: challenge.name,
    mobile: challenge.mobile,
    licenceNumber: challenge.licenceNumber,
  };
}

module.exports = {
  createChallenge,
  createRegistrationChallenge,
  verifyChallenge,
  verifyRegistrationChallenge,
};
