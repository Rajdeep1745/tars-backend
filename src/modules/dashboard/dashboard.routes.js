const express = require("express");
const { success, failure } = require("../../shared/http");
const {
  authenticate,
  allowRoles,
  verifyAccount,
} = require("../auth/auth.middleware");
const administration = require("../administration/administration.repository");
const manager = require("../manager/manager.repository");
const owner = require("../owner/owner.repository");
const officer = require("../officer/officer.repository");

const router = express.Router();

router.get(
  "/staff",
  authenticate,
  allowRoles("system_admin", "area_manager", "police_officer"),
  verifyAccount,
  async (request, response) => {
    try {
      if (request.session.role === "system_admin")
        return success(response, await administration.overview());
      if (request.session.role === "area_manager")
        return success(
          response,
          await manager.overview(request.session.userId),
        );

      const result = await officer.overview(request.session.userId);
      return result
        ? success(response, result)
        : failure(
            response,
            404,
            "OFFICER_NOT_FOUND",
            "Officer profile was not found.",
          );
    } catch {
      return failure(
        response,
        503,
        "DATABASE_UNAVAILABLE",
        "Dashboard data is temporarily unavailable.",
      );
    }
  },
);

router.get(
  "/owner",
  authenticate,
  allowRoles("vehicle_owner"),
  verifyAccount,
  async (request, response) => {
    try {
      return success(
        response,
        await owner.ownerDashboard(request.session.userId),
      );
    } catch {
      return failure(
        response,
        503,
        "DATABASE_UNAVAILABLE",
        "Dashboard data is temporarily unavailable.",
      );
    }
  },
);

module.exports = { dashboardRouter: router };
