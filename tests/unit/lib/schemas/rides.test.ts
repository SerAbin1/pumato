import { describe, it, expect } from "vite-plus/test";
import {
    RidePlaceSchema,
    RideRatingSchema,
    RideRequestSchema,
    RiderSchema,
    RideScheduleSchema,
} from "@/lib/schemas/rides";
import { DEFAULT_RIDE_SCHEDULE } from "@/lib/rides";

describe("RidePlaceSchema", () => {
    const place = { id: "gate", name: "Main Gate", active: true };

    it("accepts a place on a campus", () => {
        expect(RidePlaceSchema.safeParse({ ...place, campusId: "PU" }).success).toBe(true);
    });

    it("accepts a place on no campus, as places were before campuses", () => {
        expect(RidePlaceSchema.parse(place).campusId).toBeUndefined();
    });

    it("refuses an empty campus", () => {
        expect(RidePlaceSchema.safeParse({ ...place, campusId: "" }).success).toBe(false);
    });
});

describe("RideScheduleSchema", () => {
    it("accepts the defaults", () => {
        expect(RideScheduleSchema.safeParse(DEFAULT_RIDE_SCHEDULE).success).toBe(true);
    });

    it("refuses a confirm window that runs into the ride", () => {
        const schedule = { ...DEFAULT_RIDE_SCHEDULE, reminderMinutes: 15, confirmMinutes: 15 };
        expect(RideScheduleSchema.safeParse(schedule).success).toBe(false);
    });

});

const request = {
    name: "Asha",
    phone: "9876543210",
    pickupId: "gate",
    pickupName: "Gate 1",
    dropId: "lib",
    dropName: "Library",
    fare: 20,
    status: "pending",
    campusId: "PU",
    userId: "u1",
    createdAt: new Date(),
};

describe("RideRequestSchema", () => {
    it("needs the campus it was booked on, so only that campus's riders get it", () => {
        const { campusId: _, ...noCampus } = request;
        expect(RideRequestSchema.safeParse(noCampus).success).toBe(false);
        expect(RideRequestSchema.safeParse({ ...request, campusId: "" }).success).toBe(false);
    });

    it("defaults the rider preference to any", () => {
        expect(RideRequestSchema.parse(request).riderPreference).toBe("any");
    });

    it("accepts a female preference", () => {
        const parsed = RideRequestSchema.parse({ ...request, riderPreference: "female" });
        expect(parsed.riderPreference).toBe("female");
    });

    it("allows the full rider number only once the function reveals it", () => {
        expect(
            RideRequestSchema.safeParse({
                ...request,
                status: "completed",
                riderPhone: "9876543210",
            }).success
        ).toBe(true);
        expect(
            RideRequestSchema.safeParse({
                ...request,
                status: "completed",
                riderPhone: "98******10",
            }).success
        ).toBe(false);
    });

    it("accepts a scheduled ride booked by a signed-in user", () => {
        const scheduled = { ...request, userId: "u1", scheduledFor: new Date() };
        expect(RideRequestSchema.safeParse(scheduled).success).toBe(true);
    });

    it("refuses a scheduled ride without a user", () => {
        const { userId: _userId, ...withoutUser } = request;
        expect(
            RideRequestSchema.safeParse({ ...withoutUser, scheduledFor: new Date() }).success
        ).toBe(false);
    });

    it("fixes a scheduled ride to one passenger", () => {
        const scheduled = { ...request, scheduledFor: new Date() };
        expect(RideRequestSchema.safeParse(scheduled).success).toBe(true);
        expect(RideRequestSchema.safeParse({ ...scheduled, passengers: 1 }).success).toBe(true);
        expect(RideRequestSchema.safeParse({ ...scheduled, passengers: 2 }).success).toBe(false);
        expect(RideRequestSchema.safeParse({ ...request, passengers: 2 }).success).toBe(true);
    });

    it("accepts a ride now with the guest's exact pickup pin", () => {
        const pinned = { ...request, pickupLocation: { lat: 9.5916, lng: 76.5222, accuracy: 25 } };
        expect(RideRequestSchema.safeParse(pinned).success).toBe(true);
    });

    it("fixes a ride now to one passenger, while scheduled rides can take two", () => {
        expect(RideRequestSchema.safeParse({ ...request, passengers: 1 }).success).toBe(true);
        expect(RideRequestSchema.safeParse({ ...request, passengers: 2 }).success).toBe(false);
        expect(
            RideRequestSchema.safeParse({
                ...request,
                passengers: 2,
                scheduledFor: new Date(),
            }).success
        ).toBe(true);
    });

    it("stores the pilot's number and cancellation reason once a ride is taken", () => {
        const taken = { ...request, riderUid: "r1", riderPhone: "9876543210" };
        expect(RideRequestSchema.safeParse(taken).success).toBe(true);
        const cancelled = {
            ...taken,
            status: "pending" as const,
            pilotCancelReason: "Wrong pickup",
            pilotCancelledAt: new Date(),
        };
        expect(RideRequestSchema.safeParse(cancelled).success).toBe(true);
        expect(
            RideRequestSchema.safeParse({ ...cancelled, pilotCancelReason: "anything goes" })
                .success
        ).toBe(false);
    });

    it("refuses a pin that isn't a real coordinate", () => {
        for (const pickupLocation of [
            { lat: 91, lng: 76.5, accuracy: 25 },
            { lat: 9.5, lng: -181, accuracy: 25 },
            { lat: 9.5, lng: 76.5, accuracy: 0 },
            { lat: 9.5, lng: 76.5, accuracy: 25, label: "home" },
        ]) {
            expect(RideRequestSchema.safeParse({ ...request, pickupLocation }).success).toBe(false);
        }
    });

    it("refuses a pin on a scheduled ride", () => {
        const scheduled = {
            ...request,
            userId: "u1",
            scheduledFor: new Date(),
            pickupLocation: { lat: 9.5916, lng: 76.5222, accuracy: 25 },
        };
        expect(RideRequestSchema.safeParse(scheduled).success).toBe(false);
    });

    it("knows cancelled and expired rides", () => {
        for (const status of ["cancelled", "expired"]) {
            expect(RideRequestSchema.safeParse({ ...request, status }).success).toBe(true);
        }
    });
});

const application = {
    uid: "u1",
    email: "a@b.c",
    name: "Asha",
    phone: "9876543210",
    vehicleNumber: "KL01AB1234",
    collegeId: "R1",
    campusId: "PU",
    status: "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
};

describe("RideRatingSchema", () => {
    it("takes whole stars from one to five", () => {
        expect(RideRatingSchema.safeParse(1).success).toBe(true);
        expect(RideRatingSchema.safeParse(5).success).toBe(true);
        expect(RideRatingSchema.safeParse(0).success).toBe(false);
        expect(RideRatingSchema.safeParse(6).success).toBe(false);
        expect(RideRatingSchema.safeParse(4.5).success).toBe(false);
    });
});

describe("RiderSchema", () => {
    it("needs the campus the rider gives rides on", () => {
        const { campusId: _, ...noCampus } = application;
        expect(RiderSchema.safeParse(noCampus).success).toBe(false);
        expect(RiderSchema.safeParse({ ...application, campusId: "" }).success).toBe(false);
    });

    it("records the rider's gender", () => {
        expect(RiderSchema.parse({ ...application, gender: "female" }).gender).toBe("female");
    });

    it("refuses an unknown gender", () => {
        expect(RiderSchema.safeParse({ ...application, gender: "x" }).success).toBe(false);
    });

    it("tracks whether the pilot is locked onto a ride", () => {
        expect(RiderSchema.parse({ ...application, onRide: true }).onRide).toBe(true);
        expect(RiderSchema.parse(application).onRide).toBeUndefined();
    });
});
