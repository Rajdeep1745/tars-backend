const express = require("express");
const { success } = require("../../shared/http");
const { authenticate, allowRoles } = require("../auth/auth.middleware");
const { owner } = require("../auth/auth.service");
const router = express.Router();

router.get(
  "/staff",
  authenticate,
  allowRoles("system_admin", "area_manager", "police_officer"),
  (request, response) => {
    const byRole = {
      system_admin: {
        title: "System command centre",
        description:
          "Governance, access and policy oversight across all configured areas.",
        metrics: [
          { label: "Active areas", value: "12", change: "All operational" },
          { label: "Area managers", value: "18", change: "2 pending review" },
          { label: "Audit events", value: "3,842", change: "Last 30 days" },
        ],
        actions: [
          "Manage area managers",
          "Review audit activity",
          "Configure violations",
        ],
      },
      area_manager: {
        title: "Bengaluru Central overview",
        description:
          "Your jurisdiction is operating normally. Review the items that need a decision.",
        metrics: [
          { label: "Active officers", value: "42", change: "3 on duty now" },
          { label: "Open appeals", value: "14", change: "4 require review" },
          { label: "Collection rate", value: "78%", change: "This month" },
        ],
        actions: ["Review appeals", "Manage officers", "View area report"],
      },
      police_officer: {
        title: "Field operations",
        description:
          "Your Bengaluru Central assignment is active. Start with a vehicle search or continue your issued records.",
        metrics: [
          { label: "Issued today", value: "8", change: "₹12,400 assessed" },
          {
            label: "Pending evidence",
            value: "2",
            change: "Upload before end of shift",
          },
          {
            label: "Area status",
            value: "Active",
            change: "Bengaluru Central",
          },
        ],
        actions: ["Search vehicle", "Issue challan", "View issued challans"],
      },
    };
    return success(response, {
      ...byRole[request.session.role],
      area: request.session.area,
      user: { name: request.session.name, role: request.session.role },
    });
  },
);
router.get(
  "/owner",
  authenticate,
  allowRoles("vehicle_owner"),
  (_request, response) =>
    success(response, {
      title: "Your vehicles",
      user: { name: owner.name },
      vehicles: owner.vehicles,
      metrics: [
        { label: "Linked vehicles", value: "2" },
        { label: "Payment pending", value: "1" },
        { label: "Recent notifications", value: "3" },
      ],
    }),
);
module.exports = { dashboardRouter: router };
