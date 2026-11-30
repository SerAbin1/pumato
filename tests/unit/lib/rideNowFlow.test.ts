import { describe, it, expect } from "vite-plus/test";
import {
    CUSTOMER_CANCEL_MS,
    PILOT_CANCEL_REASONS,
    RIDE_NOW_PASSENGERS,
    isOnRide,
    secondsToCancelAfterAccept,
    userCanCancel,
    userCanConfirmRide,
} from "@/lib/rides";
import { istInstant } from "@/lib/ist";

const bookedAt = istInstant("2026-10-24", "22:10");
const stamp = (at: Date) => ({ toDate: () => at });

describe("one passenger per ride now", () => {
    it("is a fixed value, not a choice on the booking form", () => {
        expect(RIDE_NOW_PASSENGERS).toBe(1);
    });
});

describe("the customer's minute after acceptance", () => {
    const acceptedAt = new Date(bookedAt.getTime() + 60_000);
    const accepted = { status: "accepted" as const, acceptedAt: stamp(acceptedAt) };

    it("is a cancel window, not a confirm step", () => {
        expect(CUSTOMER_CANCEL_MS).toBe(60_000);
        expect(secondsToCancelAfterAccept(accepted, acceptedAt)).toBe(60);
        expect(secondsToCancelAfterAccept(accepted, new Date(acceptedAt.getTime() + 30_000))).toBe(
            30
        );
    });

    it("closes after a minute, leaving the ride with its pilot", () => {
        expect(
            secondsToCancelAfterAccept(accepted, new Date(acceptedAt.getTime() + 60_000))
        ).toBeNull();
        expect(userCanCancel(accepted, new Date(acceptedAt.getTime() + 10_000))).toBe(true);
        expect(userCanCancel(accepted, new Date(acceptedAt.getTime() + 61_000))).toBe(false);
    });
});

describe("the customer confirms a ride now by hand", () => {
    const acceptedAt = new Date(bookedAt.getTime() + 60_000);
    const accepted = { status: "accepted" as const, acceptedAt: stamp(acceptedAt) };

    it("can confirm an accepted ride now that isn't confirmed yet", () => {
        expect(userCanConfirmRide(accepted)).toBe(true);
    });

    it("can't confirm once the ride is already confirmed", () => {
        expect(userCanConfirmRide({ status: "accepted", userConfirmedAt: stamp(acceptedAt) })).toBe(
            false
        );
    });

    it("can't confirm a scheduled ride; those confirm through the pilot", () => {
        expect(
            userCanConfirmRide({
                status: "accepted",
                scheduledFor: stamp(new Date(acceptedAt.getTime() + 3_600_000)),
            })
        ).toBe(false);
    });

    it("can't confirm a ride that isn't accepted", () => {
        expect(userCanConfirmRide({ status: "pending" })).toBe(false);
        expect(userCanConfirmRide({ status: "completed" })).toBe(false);
    });
});

describe("pilot availability", () => {
    it("is ON RIDE once a ride is accepted", () => {
        expect(isOnRide({ onRide: true })).toBe(true);
        expect(isOnRide({ onRide: false })).toBe(false);
        expect(isOnRide({})).toBe(false);
    });
});

describe("pilot cancellation reasons", () => {
    it("offers short, fixed reasons that need just one tap", () => {
        expect(PILOT_CANCEL_REASONS).toEqual([
            "Wrong pickup",
            "No-show at pickup",
            "Vehicle problem",
            "Personal emergency",
        ]);
    });
});
