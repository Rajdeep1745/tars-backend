-- Development OTP verification uses short-lived encrypted tokens instead of database rows.
-- No application code writes login attempts.
DROP TABLE IF EXISTS otp_challenges;

DROP TABLE IF EXISTS login_attempts;
