const { transaction } = require("../../shared/db");
const {
  OTP_TTL_MS,
  MAX_OTP_ATTEMPTS,
  hashOtp,
  safeEqual,
} = require("./auth.service");

async function createOwnerChallenge(owner, code) {
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);
  return transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO otp_challenges (owner_id, code_hash, expires_at, attempts_remaining)
       VALUES ($1, $2, $3, $4)
       RETURNING id AS "challengeId", expires_at AS "expiresAt", attempts_remaining AS "attemptsLeft"`,
      [owner.id, hashOtp(code), expiresAt, MAX_OTP_ATTEMPTS],
    );
    return rows[0];
  });
}

async function verifyOwnerChallenge(challengeId, otp) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT challenge.id, challenge.code_hash AS "codeHash",
              challenge.expires_at AS "expiresAt", challenge.consumed_at AS "consumedAt",
              challenge.attempts_remaining AS "attemptsLeft", owner.id AS "ownerId",
              owner.mobile, users.display_name AS name
         FROM otp_challenges challenge
         JOIN owners owner ON owner.id = challenge.owner_id
         JOIN users ON users.id = owner.user_id AND users.is_active
        WHERE challenge.id = $1 FOR UPDATE`,
      [challengeId],
    );
    const challenge = rows[0];
    if (
      !challenge ||
      challenge.consumedAt ||
      challenge.attemptsLeft <= 0 ||
      new Date(challenge.expiresAt).getTime() <= Date.now()
    )
      return { error: "OTP_INVALID" };
    if (!safeEqual(hashOtp(otp), challenge.codeHash)) {
      const attemptsLeft = challenge.attemptsLeft - 1;
      await client.query(
        "UPDATE otp_challenges SET attempts_remaining = $2 WHERE id = $1",
        [challengeId, attemptsLeft],
      );
      return { error: "OTP_INVALID", attemptsLeft };
    }
    await client.query(
      "UPDATE otp_challenges SET consumed_at = now() WHERE id = $1",
      [challengeId],
    );
    return {
      owner: {
        id: challenge.ownerId,
        name: challenge.name,
        mobile: challenge.mobile,
      },
    };
  });
}

module.exports = { createOwnerChallenge, verifyOwnerChallenge };
