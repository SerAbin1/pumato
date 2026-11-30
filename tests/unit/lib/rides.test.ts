import { describe, it, expect } from "vite-plus/test";
import {
    averageRating,
    bookableDates,
    canPilotComplete,
    dropPlaces,
    DEFAULT_RIDE_SCHEDULE,
    formatDateOption,
    formatRideTime,
    isDueSoon,
    isPilotClaim,
    isApprovedPilot,
    isSchedulable,
    isInUni,
    isWaitlistedCampus,
    maskPhone,
    newlyAcceptedRides,
    occupiesRider,
    pickupAccuracyLabel,
    pickupMapsUrl,
    pricedDropPlaces,
    pricedPickupPlaces,
    rideAcceptedMessage,
    rideFeedbackUrl,
    rideReadyToComplete,
    userCanCancel,
    placesForCampus,
    riderPhoneForUser,
    rideStatus,
    routesForCampus,
    scheduledTime,
    secondsToCancelAfterAccept,
    secondsToConfirm,
    secondsToScheduledCancel,
    splitRequests,
    riderRef,
    rideFare,
    routeFare,
    routeKey,
    scheduleProblem,
    scheduledRideStatus,
    splitMyRides,
    telegramUrl,
    whatsappUrl,
} from "@/lib/rides";
import { istInstant } from "@/lib/ist";
import type { RideRequestStatus } from "@/lib/types";

describe("rider contact links", () => {
    it("builds a wa.me link from a number typed with spaces and a plus", () => {
        expect(whatsappUrl("+91 90480 86503", "hi there")).toBe(
            "https://wa.me/919048086503?text=hi%20there"
        );
    });

    it("builds a t.me link whether or not the username has an @", () => {
        expect(telegramUrl("@pumato", "hi")).toBe("https://t.me/pumato?text=hi");
        expect(telegramUrl("pumato", "hi")).toBe("https://t.me/pumato?text=hi");
    });

    it("gives a rider a short uppercase ref from their uid", () => {
        expect(riderRef("abc123xyz")).toBe("ABC123");
    });

    it("recognises an approved pilot by their rider claim", () => {
        expect(isPilotClaim({ rider: true })).toBe(true);
        expect(isPilotClaim({ rider: false })).toBe(false);
        expect(isPilotClaim({})).toBe(false);
        expect(isPilotClaim(undefined)).toBe(false);
    });
});

describe("pilot approval", () => {
    it("is an approved pilot only with the rider claim and an approved rider doc", () => {
        expect(isApprovedPilot({ status: "approved" }, true)).toBe(true);
        expect(isApprovedPilot({ status: "pending" }, true)).toBe(false);
        expect(isApprovedPilot({ status: "approved" }, false)).toBe(false);
        expect(isApprovedPilot(null, true)).toBe(false);
        expect(isApprovedPilot(undefined, true)).toBe(false);
    });
});

describe("route fares", () => {
    it("gives both directions of a route the same key", () => {
        expect(routeKey("gate", "lib")).toBe(routeKey("lib", "gate"));
    });

    it("looks up a priced route either way round", () => {
        const fares = { [routeKey("gate", "lib")]: 20 };
        expect(routeFare(fares, "gate", "lib")).toBe(20);
        expect(routeFare(fares, "lib", "gate")).toBe(20);
    });

    it("returns null for a route with no fare", () => {
        expect(routeFare({}, "gate", "lib")).toBeNull();
    });
});

describe("rideFare", () => {
    it("adds the surcharge for two passengers", () => {
        const fares = { [routeKey("gate", "lib")]: 20 };
        expect(rideFare(fares, "gate", "lib", 2)).toBe(30);
        expect(rideFare(fares, "lib", "gate", 2)).toBe(30);
    });

    it("leaves a single passenger's fare untouched", () => {
        const fares = { [routeKey("gate", "lib")]: 20 };
        expect(rideFare(fares, "gate", "lib", 1)).toBe(20);
    });

    it("stays null for an unpriced route", () => {
        expect(rideFare({}, "gate", "lib", 2)).toBeNull();
    });
});

describe("isInUni", () => {
    it("is true for a place on a campus", () => {
        expect(isInUni({ id: "sj", name: "SJ", active: true, campusId: "PU" })).toBe(true);
    });

    it("is false for a place on no campus", () => {
        expect(isInUni({ id: "station", name: "Station", active: true })).toBe(false);
        expect(isInUni(null)).toBe(false);
        expect(isInUni(undefined)).toBe(false);
    });
});

describe("placesForCampus", () => {
    const places = [
        { id: "pu-gate", name: "PU Gate", active: true, campusId: "PU" },
        { id: "ptu-gate", name: "PTU Gate", active: true, campusId: "PTU" },
        { id: "pu-old", name: "PU Old Block", active: false, campusId: "PU" },
        { id: "station", name: "Railway Station", active: true },
    ];
    const ids = (campus: string | null | undefined) =>
        placesForCampus(places, campus).map((p) => p.id);

    it("shows the campus's places and the campus-less ones", () => {
        expect(ids("PU")).toEqual(["pu-gate", "station"]);
        expect(ids("PTU")).toEqual(["ptu-gate", "station"]);
    });

    it("shows only campus-less places before a campus is picked", () => {
        expect(ids(null)).toEqual(["station"]);
        expect(ids("")).toEqual(["station"]);
    });
});

describe("routesForCampus", () => {
    const place = (id: string, campusId?: string, active = true) => ({
        id,
        name: id,
        active,
        campusId,
    });
    const places = [
        place("pu1", "PU"),
        place("pu2", "PU"),
        place("ptu1", "PTU"),
        place("ptu2", "PTU"),
        place("station"),
        place("bus"),
        place("hidden", "PU", false),
    ];
    const keys = (campus: string | null) =>
        routesForCampus(places, campus).map(([a, b]) => `${a.id}-${b.id}`);

    it("gives a campus only the routes between its own places", () => {
        expect(keys("PU")).toEqual(["pu1-pu2"]);
        expect(keys("PTU")).toEqual(["ptu1-ptu2"]);
    });

    it("gives others only the routes between places on no campus", () => {
        expect(keys(null)).toEqual(["station-bus"]);
    });
});

describe("dropPlaces", () => {
    const places = [
        { id: "sj", name: "SJ", active: true, campusId: "PU" },
        { id: "gate1", name: "Gate 1", active: true, campusId: "PU" },
        { id: "ptu-gate", name: "PTU Gate", active: true, campusId: "PTU" },
        { id: "pu", name: "PU", active: true },
        { id: "station", name: "Railway Station", active: true },
    ];
    const ids = (pickupId: string) => dropPlaces(places, "PU", pickupId).map((p) => p.id);

    it("keeps a ride from a campus place inside that campus", () => {
        expect(ids("sj")).toEqual(["gate1"]);
    });

    it("keeps a ride from a place on no campus among places on no campus", () => {
        expect(ids("pu")).toEqual(["station"]);
    });

    it("offers all of the campus's places before a pickup is picked", () => {
        expect(ids("")).toEqual(["sj", "gate1", "pu", "station"]);
    });
});

describe("selecting priced rides", () => {
    const places = [
        { id: "sj", name: "SJ", active: true, campusId: "PU" },
        { id: "gate1", name: "Gate 1", active: true, campusId: "PU" },
        { id: "lib", name: "Library", active: true, campusId: "PU" },
        { id: "ptu-gate", name: "PTU Gate", active: true, campusId: "PTU" },
        { id: "hidden", name: "Hidden", active: false, campusId: "PU" },
        { id: "pu", name: "PU", active: true },
        { id: "station", name: "Railway Station", active: true },
    ];
    // Only SJ ↔ Gate 1 and PU ↔ Station have a fare; Library has no priced route.
    const fares = {
        [routeKey("sj", "gate1")]: 20,
        [routeKey("pu", "station")]: 30,
    };
    const pickupIds = (campus: string | null) =>
        pricedPickupPlaces(places, fares, campus).map((p) => p.id);
    const dropIds = (campus: string | null, pickupId: string) =>
        pricedDropPlaces(places, fares, campus, pickupId).map((p) => p.id);

    it("offers as pickups only places that start a priced route", () => {
        expect(pickupIds("PU")).toEqual(["sj", "gate1", "pu", "station"]);
        expect(pickupIds("PTU")).toEqual(["pu", "station"]);
        expect(pickupIds(null)).toEqual(["pu", "station"]);
    });

    it("offers as drops only places with a priced route from the pickup", () => {
        expect(dropIds("PU", "sj")).toEqual(["gate1"]);
        expect(dropIds("PU", "gate1")).toEqual(["sj"]);
        expect(dropIds("PU", "pu")).toEqual(["station"]);
    });

    it("offers every priced place as a drop before a pickup is picked", () => {
        expect(dropIds("PU", "")).toEqual(["sj", "gate1", "pu", "station"]);
    });

    it("ignores hidden places and fares across campus groups", () => {
        const extra = {
            ...fares,
            [routeKey("sj", "hidden")]: 40,
            [routeKey("sj", "pu")]: 50,
        };
        expect(pricedPickupPlaces(places, extra, "PU").map((p) => p.id)).toEqual([
            "sj",
            "gate1",
            "pu",
            "station",
        ]);
        expect(pricedDropPlaces(places, extra, "PU", "sj").map((p) => p.id)).toEqual(["gate1"]);
    });

    it("offers nothing when no route has a fare", () => {
        expect(pricedPickupPlaces(places, {}, "PU")).toEqual([]);
        expect(pricedDropPlaces(places, {}, "PU", "sj")).toEqual([]);
    });
});

// 30 min lead, up to 3 days ahead.
const schedule = DEFAULT_RIDE_SCHEDULE;
// Sat 24 Oct 2026, 22:10 IST.
const now = istInstant("2026-10-24", "22:10");

describe("scheduling window", () => {
    it("refuses a time inside the minimum lead", () => {
        expect(isSchedulable(istInstant("2026-10-24", "22:30"), now, schedule)).toBe(false);
    });

    it("accepts a time exactly at the minimum lead", () => {
        expect(isSchedulable(istInstant("2026-10-24", "22:40"), now, schedule)).toBe(true);
    });

    it("accepts up to max days ahead, and not beyond", () => {
        expect(isSchedulable(istInstant("2026-10-27", "22:10"), now, schedule)).toBe(true);
        expect(isSchedulable(istInstant("2026-10-27", "22:15"), now, schedule)).toBe(false);
    });

    it("refuses a time in the past", () => {
        expect(isSchedulable(istInstant("2026-10-24", "09:00"), now, schedule)).toBe(false);
    });
});

describe("scheduleProblem", () => {
    it("asks for a time past the minimum lead", () => {
        expect(scheduleProblem(istInstant("2026-10-24", "22:30"), now, schedule)).toBe(
            "Pick a time at least 30 min from now."
        );
    });

    it("caps how far ahead a ride can be booked", () => {
        expect(scheduleProblem(istInstant("2026-10-27", "22:11"), now, schedule)).toBe(
            "You can book up to 3 days ahead."
        );
    });

    it("accepts any minute inside the window", () => {
        expect(scheduleProblem(istInstant("2026-10-24", "22:43"), now, schedule)).toBeNull();
    });
});

describe("bookable dates", () => {
    it("lists every IST day from today to the last bookable day", () => {
        expect(bookableDates(now, schedule)).toEqual([
            "2026-10-24",
            "2026-10-25",
            "2026-10-26",
            "2026-10-27",
        ]);
    });

    it("keeps today while a minute of it is still bookable", () => {
        const late = istInstant("2026-10-24", "23:20");
        expect(bookableDates(late, schedule)[0]).toBe("2026-10-24");
    });

    it("skips today once all of it is inside the lead", () => {
        const late = istInstant("2026-10-24", "23:30");
        expect(bookableDates(late, schedule)[0]).toBe("2026-10-25");
    });
});

describe("formatRideTime", () => {
    it("shows weekday, date and 12-hour IST time", () => {
        expect(formatRideTime(istInstant("2026-10-25", "16:30"))).toBe("Sun 25 Oct, 4:30 PM");
    });
});

describe("scheduled rides near their time", () => {
    const ride = istInstant("2026-10-25", "16:30");

    it("are due from the reminder time", () => {
        expect(isDueSoon(ride, istInstant("2026-10-25", "15:59"), schedule)).toBe(false);
        expect(isDueSoon(ride, istInstant("2026-10-25", "16:00"), schedule)).toBe(true);
    });

    it("occupy their rider only once due, while a ride now always does", () => {
        const early = istInstant("2026-10-25", "12:00");
        const due = istInstant("2026-10-25", "16:10");
        const scheduled = { scheduledFor: { toDate: () => ride } };
        expect(occupiesRider({}, early, schedule)).toBe(true);
        expect(occupiesRider(scheduled, early, schedule)).toBe(false);
        expect(occupiesRider(scheduled, due, schedule)).toBe(true);
    });

    it("read their time from the stored timestamp", () => {
        expect(scheduledTime({ scheduledFor: { toDate: () => ride } })).toEqual(ride);
        expect(scheduledTime({})).toBeNull();
    });
});

describe("formatDateOption", () => {
    it("names today and tomorrow, then shows the date", () => {
        expect(formatDateOption("2026-10-24", now)).toBe("Today");
        expect(formatDateOption("2026-10-25", now)).toBe("Tomorrow");
        expect(formatDateOption("2026-10-26", now)).toBe("Mon 26 Oct");
    });
});

describe("scheduledRideStatus", () => {
    const ts = { toDate: () => now };

    it("says whether the ride is still looking for a rider", () => {
        expect(scheduledRideStatus({ status: "pending" })).toBe("Waiting for a pilot");
        expect(scheduledRideStatus({ status: "pending", broadcastAt: ts })).toBe(
            "Looking for a pilot now"
        );
    });

    it("names the rider who took it, and whether they've confirmed", () => {
        expect(scheduledRideStatus({ status: "accepted", riderName: "Ravi" })).toBe(
            "Accepted by Ravi"
        );
        expect(
            scheduledRideStatus({ status: "accepted", riderName: "Ravi", riderConfirmedAt: ts })
        ).toBe("Confirmed by Ravi");
    });

    it("describes finished rides", () => {
        expect(scheduledRideStatus({ status: "completed" })).toBe("Completed");
        expect(scheduledRideStatus({ status: "cancelled" })).toBe("Cancelled");
        expect(scheduledRideStatus({ status: "expired" })).toBe("No pilot found");
    });
});

describe("a user's rides", () => {
    const at = (dateKey: string, hhmm: string) => ({ toDate: () => istInstant(dateKey, hhmm) });
    // now is 24 Oct, 22:10 IST.
    const rideNow = (status: RideRequestStatus, bookedOn = "2026-10-24", bookedAt = "21:00") => ({
        status,
        createdAt: at(bookedOn, bookedAt),
    });

    it("keeps a ride now waiting from an earlier day open", () => {
        expect(rideStatus(rideNow("pending", "2026-10-23"))).toBe("Waiting for a pilot");
        expect(rideStatus(rideNow("pending"))).toBe("Waiting for a pilot");
    });

    it("leaves accepted and scheduled rides as they stand", () => {
        expect(rideStatus({ ...rideNow("accepted", "2026-10-23"), riderName: "Ravi" })).toBe(
            "Accepted by Ravi"
        );
        expect(
            rideStatus({
                status: "pending",
                createdAt: at("2026-10-23", "10:00"),
                scheduledFor: at("2026-10-25", "09:00"),
            })
        ).toBe("Waiting for a pilot");
    });

    it("splits current rides, soonest first, from past ones, latest first", () => {
        const waiting = { id: "waiting", ...rideNow("pending", "2026-10-24", "22:00") };
        const riding = { id: "riding", ...rideNow("accepted", "2026-10-24", "21:30") };
        const tomorrow = {
            id: "tomorrow",
            status: "pending" as const,
            createdAt: at("2026-10-20", "10:00"),
            scheduledFor: at("2026-10-25", "09:00"),
        };
        const done = { id: "done", ...rideNow("completed", "2026-10-24", "08:00") };
        const oldRequest = { id: "oldRequest", ...rideNow("pending", "2026-10-23", "18:00") };
        const lastWeek = {
            id: "lastWeek",
            status: "cancelled" as const,
            createdAt: at("2026-10-10", "10:00"),
            scheduledFor: at("2026-10-17", "09:00"),
        };

        const { current, past } = splitMyRides(
            [waiting, riding, tomorrow, done, oldRequest, lastWeek],
            now
        );
        expect(current.map((r) => r.id)).toEqual(["tomorrow", "waiting", "riding", "oldRequest"]);
        expect(past.map((r) => r.id)).toEqual(["done", "lastWeek"]);
    });

    it("counts a ride just booked, before the server stamps its time, as current", () => {
        const { current } = splitMyRides([{ id: "new", status: "pending", createdAt: null }], now);
        expect(current.map((r) => r.id)).toEqual(["new"]);
    });
});

describe("acceptance notices", () => {
    const ride = (
        id: string,
        status: RideRequestStatus,
        extra: { riderName?: string; pickupName?: string; dropName?: string } = {}
    ) => ({ id, status, ...extra });

    it("only announces rides that were pending in the previous snapshot", () => {
        const accepted = ride("r1", "accepted", { riderName: "Ravi" });
        expect(newlyAcceptedRides([ride("r1", "pending")], [accepted])).toEqual([accepted]);
        expect(newlyAcceptedRides(null, [accepted])).toEqual([]);
        expect(newlyAcceptedRides([], [accepted])).toEqual([]);
        expect(newlyAcceptedRides([accepted], [accepted])).toEqual([]);
    });

    it("ignores every other status change", () => {
        expect(newlyAcceptedRides([ride("r1", "pending")], [ride("r1", "cancelled")])).toEqual([]);
        expect(newlyAcceptedRides([ride("r1", "pending")], [ride("r1", "expired")])).toEqual([]);
        expect(newlyAcceptedRides([ride("r1", "accepted")], [ride("r1", "completed")])).toEqual([]);
    });

    it("announces each newly taken ride in the order of the new snapshot", () => {
        const before = [ride("a", "pending"), ride("b", "pending"), ride("c", "pending")];
        const after = [ride("c", "accepted"), ride("a", "accepted"), ride("b", "pending")];
        expect(newlyAcceptedRides(before, after).map((r) => r.id)).toEqual(["c", "a"]);
    });

    it("names the pilot and the route in the notice", () => {
        expect(
            rideAcceptedMessage(
                ride("r1", "accepted", {
                    riderName: "Ravi",
                    pickupName: "Gate 1",
                    dropName: "Library",
                })
            )
        ).toBe("Pilot found: Ravi accepted your ride · Gate 1 → Library.");
    });

    it("reads well when the pilot's name or route is missing", () => {
        expect(rideAcceptedMessage(ride("r1", "accepted"))).toBe(
            "Pilot found: A pilot accepted your ride."
        );
        expect(rideAcceptedMessage(ride("r1", "accepted", { riderName: "Ravi" }))).toBe(
            "Pilot found: Ravi accepted your ride."
        );
    });
});

describe("averageRating", () => {
    it("rounds to one decimal place", () => {
        expect(averageRating({ ratingSum: 29, ratingCount: 6 })).toBe(4.8);
    });

    it("is null before the rider's first rating", () => {
        expect(averageRating({})).toBeNull();
        expect(averageRating({ ratingSum: 0, ratingCount: 0 })).toBeNull();
    });
});

describe("splitRequests", () => {
    const scheduled = (id: string, hhmm: string) => ({
        id,
        scheduledFor: { toDate: () => istInstant("2026-10-24", hhmm) },
    });

    it("puts scheduled rides that are due with the rides now, ahead of them", () => {
        // now is 22:10; due from 30 min before.
        const { live, later } = splitRequests<{
            id: string;
            scheduledFor?: { toDate: () => Date };
        }>(
            [{ id: "now1" }],
            [scheduled("due", "22:30"), scheduled("tonight", "23:30")],
            now,
            DEFAULT_RIDE_SCHEDULE
        );
        expect(live.map((r) => r.id)).toEqual(["due", "now1"]);
        expect(later.map((r) => r.id)).toEqual(["tonight"]);
    });
});

describe("pickup pin", () => {
    it("links the pin to Google Maps", () => {
        expect(pickupMapsUrl({ lat: 9.5916, lng: 76.5222 })).toBe(
            "https://maps.google.com/?q=9.5916,76.5222"
        );
    });

    it("rounds the accuracy to whole metres", () => {
        expect(pickupAccuracyLabel(24.6)).toBe("±25 m");
    });

    it("gives a rough fix in kilometres", () => {
        expect(pickupAccuracyLabel(1840)).toBe("±1.8 km");
    });
});

describe("waitlisted campuses", () => {
    it("takes a waitlist for PTU and PIMS only", () => {
        expect(isWaitlistedCampus("PTU")).toBe(true);
        expect(isWaitlistedCampus("PIMS")).toBe(true);
        expect(isWaitlistedCampus("PU")).toBe(false);
        expect(isWaitlistedCampus(null)).toBe(false);
    });
});

describe("maskPhone", () => {
    it("keeps the first and last two digits", () => {
        expect(maskPhone("9876543210")).toBe("98******10");
    });
});

describe("riderPhoneForUser", () => {
    const masked = "98******10";
    const full = "9876543210";

    it("shows only the masked number while the ride isn't confirmed", () => {
        expect(riderPhoneForUser({ riderPhoneMasked: masked })).toBe(masked);
        expect(riderPhoneForUser({ riderPhoneMasked: masked, riderPhone: full })).toBe(masked);
    });

    it("shows the full number once the user confirms", () => {
        expect(
            riderPhoneForUser({ riderPhoneMasked: masked, riderPhone: full, userConfirmedAt: 1 })
        ).toBe(full);
    });

    it("shows the full number once a scheduled ride's rider confirms", () => {
        expect(
            riderPhoneForUser({ riderPhoneMasked: masked, riderPhone: full, riderConfirmedAt: 1 })
        ).toBe(full);
    });

    it("keeps the masked number when the function hasn't copied a full one yet", () => {
        expect(riderPhoneForUser({ riderPhoneMasked: masked, userConfirmedAt: 1 })).toBe(masked);
    });

    it("shows nothing when no number was snapshotted", () => {
        expect(riderPhoneForUser({})).toBeNull();
    });
});

describe("secondsToConfirm", () => {
    const acceptedAt = { toDate: () => istInstant("2026-10-24", "22:10") };

    it("counts down the minute after a rider accepts", () => {
        expect(secondsToConfirm({ acceptedAt }, istInstant("2026-10-24", "22:10"))).toBe(60);
        expect(
            secondsToConfirm(
                { acceptedAt },
                new Date(istInstant("2026-10-24", "22:10").getTime() + 30_000)
            )
        ).toBe(30);
    });

    it("stops once confirmed or once the window passes", () => {
        expect(
            secondsToConfirm(
                { acceptedAt, userConfirmedAt: acceptedAt },
                istInstant("2026-10-24", "22:10:10")
            )
        ).toBeNull();
        expect(secondsToConfirm({ acceptedAt }, istInstant("2026-10-24", "22:11"))).toBeNull();
        expect(secondsToConfirm({}, istInstant("2026-10-24", "22:11"))).toBeNull();
    });
});

describe("secondsToCancelAfterAccept", () => {
    const acceptedAt = { toDate: () => istInstant("2026-10-24", "22:10") };

    it("counts down the minute a customer has to cancel after a pilot accepts", () => {
        expect(secondsToCancelAfterAccept({ acceptedAt }, istInstant("2026-10-24", "22:10"))).toBe(
            60
        );
        expect(
            secondsToCancelAfterAccept(
                { acceptedAt },
                new Date(istInstant("2026-10-24", "22:10").getTime() + 30_000)
            )
        ).toBe(30);
    });

    it("stops once the minute passes or when there's no acceptance", () => {
        expect(
            secondsToCancelAfterAccept({ acceptedAt }, istInstant("2026-10-24", "22:11"))
        ).toBeNull();
        expect(secondsToCancelAfterAccept({}, istInstant("2026-10-24", "22:11"))).toBeNull();
    });
});

describe("secondsToScheduledCancel", () => {
    const scheduledFor = { toDate: () => istInstant("2026-10-25", "16:30") };

    it("counts down to 30 minutes before the pickup time", () => {
        expect(
            secondsToScheduledCancel(
                { status: "pending", scheduledFor },
                istInstant("2026-10-25", "15:30")
            )
        ).toBe(1800);
        expect(
            secondsToScheduledCancel(
                { status: "pending", scheduledFor },
                istInstant("2026-10-25", "15:31")
            )
        ).toBe(1740);
    });

    it("stops at the deadline and ignores rides that can't auto-cancel", () => {
        expect(
            secondsToScheduledCancel(
                { status: "pending", scheduledFor },
                istInstant("2026-10-25", "16:01")
            )
        ).toBeNull();
        expect(
            secondsToScheduledCancel(
                { status: "accepted", scheduledFor },
                istInstant("2026-10-25", "15:00")
            )
        ).toBeNull();
        expect(
            secondsToScheduledCancel({ status: "pending" }, istInstant("2026-10-25", "15:00"))
        ).toBeNull();
    });
});

describe("canPilotComplete", () => {
    const scheduledFor = { toDate: () => istInstant("2026-10-25", "16:30") };

    it("waits for the scheduled pickup time", () => {
        expect(
            canPilotComplete(
                { status: "accepted", scheduledFor },
                istInstant("2026-10-25", "16:29")
            )
        ).toBe(false);
        expect(
            canPilotComplete(
                { status: "accepted", scheduledFor },
                istInstant("2026-10-25", "16:30")
            )
        ).toBe(true);
    });

    it("is only offered on an accepted scheduled ride", () => {
        expect(
            canPilotComplete({ status: "pending", scheduledFor }, istInstant("2026-10-25", "16:31"))
        ).toBe(false);
        expect(
            canPilotComplete(
                { status: "completed", scheduledFor },
                istInstant("2026-10-25", "16:31")
            )
        ).toBe(false);
        expect(canPilotComplete({ status: "accepted" }, istInstant("2026-10-25", "16:31"))).toBe(
            false
        );
    });
});

describe("userCanCancel", () => {
    const bookedAt = { toDate: () => istInstant("2026-10-24", "22:10") };
    const acceptedAt = { toDate: () => istInstant("2026-10-24", "22:12") };

    it("allows cancelling freely while the ride waits for a pilot", () => {
        expect(
            userCanCancel(
                { status: "pending", createdAt: bookedAt },
                istInstant("2026-10-24", "22:12")
            )
        ).toBe(true);
        expect(
            userCanCancel(
                {
                    status: "pending",
                    createdAt: bookedAt,
                    scheduledFor: { toDate: () => istInstant("2026-10-25", "09:00") },
                },
                istInstant("2026-10-24", "22:10")
            )
        ).toBe(true);
    });

    it("keeps an accepted scheduled ride cancellable until its pilot completes it", () => {
        const scheduledFor = { toDate: () => istInstant("2026-10-25", "09:00") };
        expect(
            userCanCancel(
                { status: "accepted", acceptedAt, createdAt: bookedAt, scheduledFor },
                istInstant("2026-10-25", "08:30")
            )
        ).toBe(true);
        expect(
            userCanCancel(
                {
                    status: "accepted",
                    acceptedAt,
                    createdAt: bookedAt,
                    scheduledFor,
                    userConfirmedAt: acceptedAt,
                },
                istInstant("2026-10-25", "09:05")
            )
        ).toBe(true);
    });

    it("allows cancelling a ride now only inside the minute after acceptance", () => {
        expect(
            userCanCancel(
                { status: "accepted", acceptedAt, createdAt: bookedAt },
                new Date(acceptedAt.toDate().getTime() + 10_000)
            )
        ).toBe(true);
        expect(
            userCanCancel(
                { status: "accepted", acceptedAt, createdAt: bookedAt },
                new Date(acceptedAt.toDate().getTime() + 61_000)
            )
        ).toBe(false);
    });

    it("never cancels a ride once it's confirmed", () => {
        expect(
            userCanCancel(
                {
                    status: "accepted",
                    acceptedAt,
                    createdAt: bookedAt,
                    userConfirmedAt: acceptedAt,
                },
                new Date(acceptedAt.toDate().getTime() + 10_000)
            )
        ).toBe(false);
    });

    it("never cancels a ride that's finished", () => {
        for (const status of ["completed", "cancelled", "expired"] as const) {
            expect(
                userCanCancel({ status, createdAt: bookedAt }, istInstant("2026-10-24", "22:14"))
            ).toBe(false);
        }
    });

    it("lets the user cancel a ride now whenever it's still pending", () => {
        expect(
            userCanCancel(
                { status: "pending", createdAt: bookedAt },
                istInstant("2026-10-25", "22:14")
            )
        ).toBe(true);
    });

    it("keeps a scheduled ride's cancellation open until its time", () => {
        expect(
            userCanCancel(
                {
                    status: "pending",
                    createdAt: bookedAt,
                    scheduledFor: { toDate: () => istInstant("2026-10-25", "09:00") },
                },
                istInstant("2026-10-25", "09:00")
            )
        ).toBe(false);
    });
});

describe("rideReadyToComplete", () => {
    it("lets the pilot finish a ride-now once the user confirmed", () => {
        expect(
            rideReadyToComplete({
                status: "accepted",
                userConfirmedAt: { toDate: () => new Date() },
            })
        ).toBe(true);
    });

    it("lets the pilot finish a scheduled ride they confirmed", () => {
        expect(
            rideReadyToComplete({
                status: "accepted",
                riderConfirmedAt: { toDate: () => new Date() },
            })
        ).toBe(true);
    });

    it("holds the button until the ride is confirmed", () => {
        expect(rideReadyToComplete({ status: "accepted" })).toBe(false);
        expect(rideReadyToComplete({ status: "pending" })).toBe(false);
        expect(rideReadyToComplete({ status: "completed", userConfirmedAt: 1 })).toBe(false);
        expect(rideReadyToComplete({ status: "cancelled", riderConfirmedAt: 1 })).toBe(false);
    });
});

describe("rideFeedbackUrl", () => {
    const ride = { id: "abc123", pickupName: "Gate 1", dropName: "Library", fare: 20 };

    it("prefills a report mail with the ride details", () => {
        const url = new URL(rideFeedbackUrl("report", ride));
        expect(url.protocol).toBe("mailto:");
        expect(url.pathname).toBe("pumato.feedbacks@gmail.com");
        expect(url.searchParams.get("subject")).toBe("Ride report");
        expect(url.searchParams.get("body")).toContain("abc123");
        expect(url.searchParams.get("body")).toContain("Gate 1 → Library");
        expect(url.searchParams.get("body")).toContain("₹20");
    });

    it("marks feedback mails apart from reports", () => {
        const url = new URL(rideFeedbackUrl("feedback", ride));
        expect(url.searchParams.get("subject")).toBe("Pumato feedback");
    });

    it("leaves a route without a set fare out of the body", () => {
        const url = new URL(rideFeedbackUrl("report", { ...ride, fare: null }));
        expect(url.searchParams.get("body")).not.toContain("Fare");
    });

    it("escapes a route whose name needs encoding", () => {
        const url = new URL(rideFeedbackUrl("report", { ...ride, dropName: "Library & Café" }));
        expect(url.searchParams.get("body")).toContain("Library & Café");
    });
});
