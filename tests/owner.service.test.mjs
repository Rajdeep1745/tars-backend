import { describe, expect, it } from "vitest";
import ownerService from "../src/modules/owner/owner.service.js";

describe("owner service", () => {
  it("does not disclose a different owner's vehicle or challan", () => {
    expect(ownerService.ownVehicle("other-owner", "veh-001")).toBeUndefined();
    expect(ownerService.ownChallan("other-owner", "chal-001")).toBeUndefined();
  });

  it("creates one pending payment per outstanding challan", () => {
    const first = ownerService.startPayment("own-001", "chal-001");
    const second = ownerService.startPayment("own-001", "chal-001");
    expect(first.payment.status).toBe("awaiting_confirmation");
    expect(second.reused).toBe(true);
    expect(second.payment.id).toBe(first.payment.id);
  });

  it("makes payment callbacks idempotent", () => {
    const payment = ownerService.startPayment("own-001", "chal-001").payment;
    const first = ownerService.applyPaymentCallback({ eventId: "evt-owner-test", paymentId: payment.id, status: "successful" });
    const repeated = ownerService.applyPaymentCallback({ eventId: "evt-owner-test", paymentId: payment.id, status: "successful" });
    expect(first.duplicate).toBe(false);
    expect(repeated.duplicate).toBe(true);
    expect(ownerService.ownChallan("own-001", "chal-001").paymentStatus).toBe("paid");
  });
});
