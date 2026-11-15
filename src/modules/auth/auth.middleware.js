const { failure } = require("../../shared/http");
const { verifyToken } = require("./auth.service");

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
module.exports = { authenticate, allowRoles, readSession };
