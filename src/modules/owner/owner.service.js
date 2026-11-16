const crypto = require("crypto");

// This repository is the deterministic development adapter. It mirrors the owner
// aggregate and is deliberately kept behind the routes/service boundary so it can
// be replaced by the PostgreSQL repository after migrations are applied.
const state = {
  vehicles: [
    {
      id: "veh-001",
      ownerId: "own-001",
      registration: "KA01AB1234",
      make: "Tata Nexon",
      type: "SUV",
      status: "active",
    },
    {
      id: "veh-002",
      ownerId: "own-001",
      registration: "KA03CD5678",
      make: "Honda City",
      type: "Sedan",
      status: "active",
    },
  ],
  challans: [
    {
      id: "chal-001",
      ownerId: "own-001",
      vehicleId: "veh-002",
      number: "TARS-2026-000184",
      issuedAt: "2026-11-05T08:30:00.000Z",
      location: "MG Road, Bengaluru",
      officer: "Inspector Arjun Shah",
      total: "1500.00",
      paymentStatus: "unpaid",
      violations: [
        { type: "Signal violation", amount: "1000.00" },
        { type: "No parking", amount: "500.00" },
      ],
      evidence: [
        {
          id: "evd-001",
          name: "Roadside camera image",
          type: "image/jpeg",
          capturedAt: "2026-11-05T08:29:00.000Z",
        },
      ],
    },
    {
      id: "chal-002",
      ownerId: "own-001",
      vehicleId: "veh-001",
      number: "TARS-2026-000139",
      issuedAt: "2026-10-12T11:10:00.000Z",
      location: "Indiranagar 100 Feet Road",
      officer: "Officer Meera Iyer",
      total: "500.00",
      paymentStatus: "paid",
      violations: [{ type: "Parking violation", amount: "500.00" }],
      evidence: [],
    },
  ],
  payments: [
    {
      id: "pay-001",
      ownerId: "own-001",
      challanId: "chal-002",
      reference: "PAY-2026-000139",
      amount: "500.00",
      status: "successful",
      createdAt: "2026-10-13T09:20:00.000Z",
    },
  ],
  appeals: [
    {
      id: "apl-001",
      ownerId: "own-001",
      challanId: "chal-002",
      reference: "APL-2026-000041",
      reason: "The vehicle was in a marked loading area.",
      status: "under_review",
      submittedAt: "2026-10-14T10:15:00.000Z",
      history: [
        {
          status: "submitted",
          note: "Appeal received",
          at: "2026-10-14T10:15:00.000Z",
        },
        {
          status: "under_review",
          note: "Assigned to Bengaluru Central",
          at: "2026-10-15T07:30:00.000Z",
        },
      ],
      evidence: [],
    },
  ],
  notifications: [
    {
      id: "ntf-001",
      ownerId: "own-001",
      title: "Payment received",
      message: "Payment PAY-2026-000139 was recorded successfully.",
      type: "payment",
      reference: "PAY-2026-000139",
      target: "/owner/payments",
      read: false,
      createdAt: "2026-10-13T09:21:00.000Z",
      deliveryStatus: "sent",
    },
    {
      id: "ntf-002",
      ownerId: "own-001",
      title: "Appeal under review",
      message: "Your appeal APL-2026-000041 is being reviewed.",
      type: "appeal",
      reference: "APL-2026-000041",
      target: "/owner/appeals",
      read: false,
      createdAt: "2026-10-15T07:31:00.000Z",
      deliveryStatus: "sent",
    },
  ],
  paymentEvents: [],
};

function ownerVehicles(ownerId) {
  return state.vehicles.filter((vehicle) => vehicle.ownerId === ownerId);
}
function ownVehicle(ownerId, id) {
  return ownerVehicles(ownerId).find((vehicle) => vehicle.id === id);
}
function ownChallan(ownerId, id) {
  return state.challans.find(
    (item) => item.id === id && item.ownerId === ownerId,
  );
}
function ownPayment(ownerId, id) {
  return state.payments.find(
    (item) => item.id === id && item.ownerId === ownerId,
  );
}
function ownAppeal(ownerId, id) {
  return state.appeals.find(
    (item) => item.id === id && item.ownerId === ownerId,
  );
}
function ownNotification(ownerId, id) {
  return state.notifications.find(
    (item) => item.id === id && item.ownerId === ownerId,
  );
}
function list(ownerId, collection, predicate = () => true) {
  return collection.filter(
    (item) => item.ownerId === ownerId && predicate(item),
  );
}
function notify(ownerId, title, message, type, reference, target) {
  const notification = {
    id: crypto.randomUUID(),
    ownerId,
    title,
    message,
    type,
    reference,
    target,
    read: false,
    createdAt: new Date().toISOString(),
    deliveryStatus: "queued",
  };
  state.notifications.unshift(notification);
  return notification;
}
function dashboard(ownerId, selectedVehicleId) {
  const vehicles = ownerVehicles(ownerId);
  const selected = selectedVehicleId
    ? ownVehicle(ownerId, selectedVehicleId)
    : undefined;
  const challans = list(
    ownerId,
    state.challans,
    (item) => !selected || item.vehicleId === selected.id,
  );
  const pending = challans
    .filter((item) => item.paymentStatus !== "paid")
    .reduce((sum, item) => sum + Number(item.total), 0);
  return {
    vehicles,
    selectedVehicleId: selected?.id ?? null,
    metrics: [
      { label: "Linked vehicles", value: String(vehicles.length) },
      {
        label: "Outstanding fines",
        value: `₹${pending.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`,
      },
      {
        label: "Unread notifications",
        value: String(
          list(ownerId, state.notifications, (item) => !item.read).length,
        ),
      },
    ],
    recentChallans: challans.slice(0, 3),
  };
}
function startPayment(ownerId, challanId) {
  const challan = ownChallan(ownerId, challanId);
  if (!challan) return { error: "CHALLAN_NOT_FOUND" };
  if (challan.paymentStatus === "paid")
    return { error: "CHALLAN_ALREADY_PAID" };
  const existing = state.payments.find(
    (item) =>
      item.challanId === challanId &&
      ["pending", "awaiting_confirmation"].includes(item.status),
  );
  if (existing) return { payment: existing, reused: true };
  const payment = {
    id: crypto.randomUUID(),
    ownerId,
    challanId,
    reference: `PAY-${new Date().getFullYear()}-${String(state.payments.length + 1).padStart(6, "0")}`,
    amount: challan.total,
    status: "awaiting_confirmation",
    createdAt: new Date().toISOString(),
  };
  state.payments.unshift(payment);
  challan.paymentStatus = "awaiting_confirmation";
  return { payment, reused: false };
}
function applyPaymentCallback(input) {
  const payment = state.payments.find((item) => item.id === input.paymentId);
  if (!payment) return { error: "PAYMENT_NOT_FOUND" };
  if (state.paymentEvents.some((event) => event.eventId === input.eventId))
    return { payment, duplicate: true };
  state.paymentEvents.push({
    eventId: input.eventId,
    paymentId: payment.id,
    status: input.status,
    receivedAt: new Date().toISOString(),
  });
  payment.status = input.status;
  const challan = state.challans.find((item) => item.id === payment.challanId);
  if (input.status === "successful") {
    challan.paymentStatus = "paid";
    notify(
      payment.ownerId,
      "Payment received",
      `Payment ${payment.reference} was recorded successfully.`,
      "payment",
      payment.reference,
      "/owner/payments",
    );
  }
  if (input.status === "failed") challan.paymentStatus = "unpaid";
  return { payment, duplicate: false };
}
function createAppeal(ownerId, input) {
  const challan = ownChallan(ownerId, input.challanId);
  if (!challan) return { error: "CHALLAN_NOT_FOUND" };
  if (
    state.appeals.some(
      (item) =>
        item.challanId === challan.id &&
        !["withdrawn", "resolved"].includes(item.status),
    )
  )
    return { error: "APPEAL_EXISTS" };
  const at = new Date().toISOString();
  const appeal = {
    id: crypto.randomUUID(),
    ownerId,
    challanId: challan.id,
    reference: `APL-${new Date().getFullYear()}-${String(state.appeals.length + 1).padStart(6, "0")}`,
    reason: input.reason,
    status: "submitted",
    submittedAt: at,
    history: [{ status: "submitted", note: "Appeal received", at }],
    evidence: input.evidence ?? [],
  };
  state.appeals.unshift(appeal);
  notify(
    ownerId,
    "Appeal submitted",
    `Your appeal ${appeal.reference} has been submitted.`,
    "appeal",
    appeal.reference,
    "/owner/appeals",
  );
  return { appeal };
}
module.exports = {
  state,
  ownerVehicles,
  ownVehicle,
  ownChallan,
  ownPayment,
  ownAppeal,
  ownNotification,
  list,
  dashboard,
  startPayment,
  applyPaymentCallback,
  createAppeal,
  notify,
};
