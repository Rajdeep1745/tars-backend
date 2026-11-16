const express = require("express");
const { success, failure } = require("../../shared/http");
const { requireDatabase } = require("../../shared/db");
const { authenticate, allowRoles } = require("../auth/auth.middleware");
const administration = require("../administration/administration.repository");
const manager = require("../manager/manager.repository");
const owner = require("../owner/owner.repository");

const router = express.Router();

router.get(
  "/staff",
  authenticate,
  allowRoles("system_admin", "area_manager", "police_officer"),
  async (request, response) => {
    try {
      if (request.session.role === "system_admin")
        return success(response, await administration.overview());
      if (request.session.role === "area_manager")
        return success(
          response,
          await manager.overview(request.session.userId),
        );

      const { rows } = await requireDatabase().query(
        `SELECT users.display_name AS name, areas.name AS area,
                count(challans.id)::int AS "issuedToday",
                COALESCE(sum(challans.total_amount),0)::float8 AS "assessedToday"
           FROM users
           LEFT JOIN officer_area_assignments assignment ON assignment.officer_id=users.id AND assignment.active_to IS NULL
           LEFT JOIN areas ON areas.id=assignment.area_id
           LEFT JOIN challans ON challans.officer_id=users.id AND challans.issued_at::date=CURRENT_DATE
          WHERE users.id=$1 GROUP BY users.id,areas.name`,
        [request.session.userId],
      );
      return rows[0]
        ? success(response, rows[0])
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
