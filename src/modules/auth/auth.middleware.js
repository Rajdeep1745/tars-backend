const { failure } = require("../../shared/http");
const { verifyToken } = require("./auth.service");
const { requireDatabase } = require("../../shared/db");

function readSession(request) {
  const match = request.headers.cookie?.match(/(?:^|;\s*)tars_session=([^;]+)/);
  return verifyToken(match?.[1]);
}
function authenticate(request, response, next) {
  const session = readSession(request);
  if (!session)
    return failure(
      response,
      401,
      "AUTHENTICATION_REQUIRED",
      "Please sign in to continue.",
    );
  request.session = session;
  next();
}
async function verifyAccount(request, response, next) {
  const session = request.session;
  try {
    const { rowCount } = await requireDatabase().query(
      `SELECT 1 FROM users u WHERE u.id=$1 AND u.role=$2
         AND (u.role <> 'police_officer' OR (
           u.officer_enabled AND EXISTS (
             SELECT 1 FROM officer_area_assignments oa
             JOIN area_manager_assignments ma ON ma.manager_id=oa.manager_id AND ma.active_from <= CURRENT_DATE
             JOIN areas a ON a.id=ma.area_id AND a.is_active
             WHERE oa.officer_id=u.id AND oa.active_from <= CURRENT_DATE
           )
         ))`,
      [session.userId, session.role],
    );
    if (!rowCount)
      return failure(
        response,
        401,
        "AUTHENTICATION_REQUIRED",
        "Please sign in to continue.",
      );
    next();
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The account service is temporarily unavailable.",
    );
  }
}
function allowRoles(...roles) {
  return (request, response, next) =>
    roles.includes(request.session.role)
      ? next()
      : failure(
          response,
          403,
          "FORBIDDEN",
          "You do not have permission to access this resource.",
        );
}
module.exports = { authenticate, allowRoles, verifyAccount, readSession };
