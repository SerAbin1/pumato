import {
    addDaysToISTDateKey,
    formatISTDateKey,
    fromMinutes,
    IST_TIME_ZONE,
    istInstant,
    istNow,
} from "@/lib/ist";
import { format12h } from "@/lib/formatters";
import { PILOT_CANCEL_REASONS, WAITLISTED_CAMPUSES } from "@/lib/schemas/rides";
import type { RideFares, RidePlace, RideRequestStatus, RideSchedule } from "@/lib/types";

/** Short code the rider quotes in chat so the admin can find their application. */
export const riderRef = (uid: string) => uid.slice(0, 6).toUpperCase();

/** Approved pilots carry the `rider` custom claim; it is removed when they're revoked. */
export const isPilotClaim = (claims: Record<string, unknown> | null | undefined) =>
    claims?.rider === true;

/**
 * True when the rider is an approved pilot: the `rider` claim Firebase grants
 * them *and* an approved rider doc. The claim alone means nothing without approval.
 */
export const isApprovedPilot = (
    rider: { status?: string } | null | undefined,
    hasPilotClaim: boolean
) => hasPilotClaim && rider?.status === "approved";

export const riderVerificationMessage = (rider: { name: string; uid: string }) =>
    `Hi! I've applied to be a pilot on Pumato Rides.\n\nName: ${rider.name}\nRef: ${riderRef(rider.uid)}\n\nSharing my documents for verification.`;

/** Strips everything but digits, so "+91 90480 86503" works as a wa.me number. */
export const whatsappUrl = (number: string, text: string) =>
    `https://wa.me/${number.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;

/** Accepts the username with or without a leading "@". */
export const telegramUrl = (username: string, text: string) =>
    `https://t.me/${username.replace(/^@/, "")}?text=${encodeURIComponent(text)}`;

export const activePlaces = (places: RidePlace[]) => places.filter((p) => p.active);

/** The places a user on `campus` can book: that campus's, plus those on no campus. */
export const placesForCampus = (places: RidePlace[], campus: string | null | undefined) =>
    activePlaces(places).filter((p) => !p.campusId || p.campusId === campus);

/**
 * A route stays inside one campus, or between places on no campus: a campus as
 * a whole (e.g. "PU") is itself a place on no campus, for rides off it.
 */
const sameGroup = (a: RidePlace, b: RidePlace) => (a.campusId ?? null) === (b.campusId ?? null);

/** Where a user on `campus` can go from the pickup; all their places before one is picked. */
export const dropPlaces = (
    places: RidePlace[],
    campus: string | null | undefined,
    pickupId: string
) => {
    const options = placesForCampus(places, campus);
    const pickup = options.find((p) => p.id === pickupId);
    return pickup ? options.filter((p) => p.id !== pickupId && sameGroup(p, pickup)) : options;
};

/** Pairs of active places to price: a campus's own routes, or others' (null) between places on no campus. */
export const routesForCampus = (places: RidePlace[], campus: string | null) => {
    const group = activePlaces(places).filter((p) => (p.campusId ?? null) === campus);
    return group.flatMap((a, i) => group.slice(i + 1).map((b) => [a, b] as const));
};

/** Sorted, so A → B and B → A share one fare. */
export const routeKey = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** @returns the route's fare, or null if the admin hasn't priced it */
export const routeFare = (fares: RideFares, pickupId: string, dropId: string) =>
    fares[routeKey(pickupId, dropId)] ?? null;

/** Extra fare added when two passengers share a ride. */
export const PASSENGER_SURCHARGE = 10;

/** The route fare, plus the passenger surcharge for two passengers; null if unpriced. */
export const rideFare = (
    fares: RideFares,
    pickupId: string,
    dropId: string,
    passengers: number
) => {
    const base = routeFare(fares, pickupId, dropId);
    if (base === null) return null;
    return passengers === 2 ? base + PASSENGER_SURCHARGE : base;
};

/** Places that start at least one route with a fare; only these can be picked up from. */
export const pricedPickupPlaces = (
    places: RidePlace[],
    fares: RideFares,
    campus: string | null | undefined
) => {
    const options = placesForCampus(places, campus);
    return options.filter((pickup) =>
        options.some(
            (drop) =>
                drop.id !== pickup.id &&
                sameGroup(drop, pickup) &&
                routeFare(fares, pickup.id, drop.id) !== null
        )
    );
};

/** Drops with a set fare from `pickupId`; before one is picked, every priced place. */
export const pricedDropPlaces = (
    places: RidePlace[],
    fares: RideFares,
    campus: string | null | undefined,
    pickupId: string
) =>
    pickupId
        ? dropPlaces(places, campus, pickupId).filter(
              (p) => routeFare(fares, pickupId, p.id) !== null
          )
        : pricedPickupPlaces(places, fares, campus);

/** Whether a place sits inside a university campus (rather than on no campus). */
export const isInUni = (place: RidePlace | null | undefined) => !!place?.campusId;

export const formatFare = (fare: number) => `₹${fare}`;

export const DEFAULT_RIDE_SCHEDULE: RideSchedule = {
    reminderMinutes: 30,
    confirmMinutes: 15,
    minLeadMinutes: 30,
    maxDaysAhead: 3,
};

/** A ride now always carries exactly one passenger. */
export const RIDE_NOW_PASSENGERS = 1;

export { PILOT_CANCEL_REASONS };

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Mirrors SCHEDULED_AUTO_CANCEL_MINUTES in functions/src/ride-flow.ts. */
export const SCHEDULED_AUTO_CANCEL_MINUTES = 30;

/** Whether a ride can be booked for `at`: past the minimum lead, within max days ahead. */
export const isSchedulable = (at: Date, now: Date, schedule: RideSchedule) =>
    scheduleProblem(at, now, schedule) === null;

/** Why a ride can't be booked for `at`, or null when it can. */
export const scheduleProblem = (at: Date, now: Date, schedule: RideSchedule) => {
    const lead = at.getTime() - now.getTime();
    if (lead < schedule.minLeadMinutes * MINUTE_MS) {
        return `Pick a time at least ${schedule.minLeadMinutes} min from now.`;
    }
    if (lead > schedule.maxDaysAhead * DAY_MS) {
        return `You can book up to ${schedule.maxDaysAhead} days ahead.`;
    }
    return null;
};

/** IST days ("YYYY-MM-DD") with at least one schedulable minute. */
export const bookableDates = (now: Date, schedule: RideSchedule) => {
    const today = istNow(now);
    return Array.from({ length: schedule.maxDaysAhead + 1 }, (_, i) =>
        formatISTDateKey(addDaysToISTDateKey(today, i))
    ).filter(
        (dateKey) =>
            isSchedulable(istInstant(dateKey, "23:59"), now, schedule) ||
            isSchedulable(istInstant(dateKey, "00:00"), now, schedule)
    );
};

const rideDayFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TIME_ZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
});

/** "Sun 25 Oct, 4:30 PM", in IST. */
export const formatRideTime = (at: Date) =>
    `${rideDayFormatter.format(at)}, ${format12h(fromMinutes(istNow(at).timeInMinutes))}`;

/** A scheduled ride's time from its stored timestamp, or null for a ride now. */
export const scheduledTime = (ride: { scheduledFor?: { toDate: () => Date } }) =>
    ride.scheduledFor?.toDate() ?? null;

/** Whether a scheduled ride has reached its reminder time, when it's treated like a ride now. */
export const isDueSoon = (scheduledFor: Date, now: Date, schedule: RideSchedule) =>
    scheduledFor.getTime() - schedule.reminderMinutes * MINUTE_MS <= now.getTime();

/** A rider takes one ride at a time; a scheduled ride only counts once it's due. */
export const occupiesRider = (
    ride: { scheduledFor?: { toDate: () => Date } },
    now: Date,
    schedule: RideSchedule
) => {
    const at = scheduledTime(ride);
    return at === null || isDueSoon(at, now, schedule);
};

/** "Today", "Tomorrow", or "Mon 26 Oct" for an IST day ("YYYY-MM-DD"). */
export const formatDateOption = (dateKey: string, now: Date) => {
    const today = istNow(now);
    if (dateKey === formatISTDateKey(today)) return "Today";
    if (dateKey === formatISTDateKey(addDaysToISTDateKey(today, 1))) return "Tomorrow";
    return rideDayFormatter.format(istInstant(dateKey, "12:00"));
};

/** Where a scheduled ride stands, for the user who booked it. */
export const scheduledRideStatus = (ride: {
    status: RideRequestStatus;
    riderName?: string;
    broadcastAt?: unknown;
    riderConfirmedAt?: unknown;
}) => {
    switch (ride.status) {
        case "pending":
            return ride.broadcastAt ? "Looking for a pilot now" : "Waiting for a pilot";
        case "accepted":
            return `${ride.riderConfirmedAt ? "Confirmed" : "Accepted"} by ${ride.riderName}`;
        case "completed":
            return "Completed";
        case "cancelled":
            return "Cancelled";
        case "expired":
            return "No pilot found";
    }
};

type Stamp = { toDate: () => Date };

type MyRide = {
    status: RideRequestStatus;
    scheduledFor?: Stamp;
    // Null until the server stamps a ride just booked.
    createdAt?: Stamp | null;
};

/** When the ride happens: its scheduled time, or when a ride now was booked. */
export const rideTime = (ride: MyRide, now: Date) =>
    scheduledTime(ride) ?? ride.createdAt?.toDate() ?? now;

/** Where any of the user's rides stands, ride now or scheduled. */
export const rideStatus = (ride: MyRide & Parameters<typeof scheduledRideStatus>[0]) =>
    scheduledRideStatus(ride);

/**
 * Rides that went from waiting to accepted between two snapshots of the user's
 * rides. The first snapshot announces nothing: on a reload the status is simply
 * already there.
 */
export const newlyAcceptedRides = <T extends { id: string; status: RideRequestStatus }>(
    before: T[] | null,
    after: T[]
): T[] => {
    if (!before) return [];
    const previous = new Map(before.map((ride) => [ride.id, ride.status] as const));
    return after.filter(
        (ride) => previous.get(ride.id) === "pending" && ride.status === "accepted"
    );
};

/** The in-app notice when a pilot takes a ride, using only fields the user may see. */
export const rideAcceptedMessage = (ride: {
    riderName?: string;
    pickupName?: string;
    dropName?: string;
}) => {
    const route =
        ride.pickupName && ride.dropName ? ` · ${ride.pickupName} → ${ride.dropName}` : "";
    return `Pilot found: ${ride.riderName ?? "A pilot"} accepted your ride${route}.`;
};

/** Still waiting for, or with, a rider. */
export const isOpenRide = (ride: MyRide) => ride.status === "pending" || ride.status === "accepted";

/** The user's rides still under way, latest first, and the rest, latest first. */
export const splitMyRides = <T extends MyRide>(rides: T[], now: Date) => {
    const byTime = (a: T, b: T) => rideTime(a, now).getTime() - rideTime(b, now).getTime();
    return {
        current: rides.filter(isOpenRide).sort((a, b) => byTime(b, a)),
        past: rides.filter((r) => !isOpenRide(r)).sort((a, b) => byTime(b, a)),
    };
};

/** "2 passengers", or null for a single passenger (the usual case, so not worth a badge). */
export const passengersLabel = (passengers: number | undefined) =>
    passengers && passengers > 1 ? `${passengers} passengers` : null;

/** A Google Maps link to the user's pin; a plain search URL, so no API key. */
export const pickupMapsUrl = ({ lat, lng }: { lat: number; lng: number }) =>
    `https://maps.google.com/?q=${lat},${lng}`;

/** "±25 m", or "±1.8 km" for a rough fix (a laptop on Wi-Fi). */
export const pickupAccuracyLabel = (metres: number) =>
    metres < 1000 ? `±${Math.round(metres)} m` : `±${(metres / 1000).toFixed(1)} km`;

/** The rider's average stars to one decimal, or null before their first rating. */
export const averageRating = ({
    ratingSum = 0,
    ratingCount = 0,
}: {
    ratingSum?: number;
    ratingCount?: number;
}) => (ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null);

/** Fare bumps a user can offer to attract riders, in rupees. */
export const FARE_OFFER_STEPS = [5, 10, 15] as const;

/** Campuses that take a waitlist instead of ride bookings. */
export const isWaitlistedCampus = (campus: string | null | undefined): boolean =>
    !!campus && (WAITLISTED_CAMPUSES as readonly string[]).includes(campus);

/**
 * "98******10": enough for the user to recognise the rider's number, not enough
 * to read it. Mirrors maskPhone in functions/src/ride-flow.ts.
 */
export const maskPhone = (phone: string) => {
    const digits = phone.replace(/\D/g, "");
    if (digits.length <= 4) return "*".repeat(digits.length);
    return `${digits.slice(0, 2)}${"*".repeat(digits.length - 4)}${digits.slice(-2)}`;
};

/**
 * The pilot's number the user may see: masked until the ride is confirmed, then
 * the full number the function copied from the rider's application. The stamps
 * also guard against a full copy reaching an unconfirmed ride early. Ride-now
 * rides get the number at accept instead; the UI uses the snapshot for those.
 */
export const riderPhoneForUser = (ride: {
    riderPhone?: string | null;
    riderPhoneMasked?: string | null;
    userConfirmedAt?: unknown;
    riderConfirmedAt?: unknown;
}): string | null => {
    const confirmed = !!(ride.userConfirmedAt || ride.riderConfirmedAt);
    return (confirmed ? ride.riderPhone : null) || ride.riderPhoneMasked || null;
};

/** How long a customer has to confirm or cancel after a pilot accepts. */
export const USER_CONFIRM_MS = 60_000;

/** When a scheduled ride's acceptance auto-confirms, from the stored timestamp. */
export const userConfirmDeadline = (ride: { acceptedAt?: { toDate?: () => Date } | null }) =>
    ride.acceptedAt?.toDate?.()
        ? new Date(ride.acceptedAt.toDate().getTime() + USER_CONFIRM_MS)
        : null;

/** Seconds left in the scheduled confirm window, or null once it has passed. */
export const secondsToConfirm = (
    ride: { acceptedAt?: { toDate?: () => Date } | null; userConfirmedAt?: unknown },
    now: Date
) => {
    if (ride.userConfirmedAt) return null;
    const deadline = userConfirmDeadline(ride);
    if (!deadline) return null;
    const left = Math.ceil((deadline.getTime() - now.getTime()) / 1000);
    return left > 0 ? left : null;
};

/** How long a ride-now customer has to cancel; there's no confirm step for them. */
export const CUSTOMER_CANCEL_MS = USER_CONFIRM_MS;

/** Seconds left in that cancel window, or null once it has passed. */
export const secondsToCancelAfterAccept = (
    ride: { acceptedAt?: { toDate?: () => Date } | null },
    now: Date
) => {
    const accepted = ride.acceptedAt?.toDate?.();
    if (!accepted) return null;
    const deadline = accepted.getTime() + CUSTOMER_CANCEL_MS;
    const left = Math.ceil((deadline - now.getTime()) / 1000);
    return left > 0 ? left : null;
};

/**
 * Whether the customer may confirm their accepted ride now by hand. There's no
 * automatic sweep: the user confirms (or cancels) whenever they're ready, and
 * confirming reveals the pilot's full number. Scheduled rides confirm through
 * their pilot instead. Mirrors the userConfirmedAt rule in firestore.rules.
 */
export const userCanConfirmRide = (ride: {
    status: RideRequestStatus;
    scheduledFor?: Stamp;
    userConfirmedAt?: unknown;
}): boolean => ride.status === "accepted" && !scheduledTime(ride) && !ride.userConfirmedAt;

/** True when the pilot is locked onto a ride and cannot take another one. */
export const isOnRide = (rider: { onRide?: boolean } | null | undefined) => rider?.onRide === true;

/** When an unaccepted scheduled ride is auto-cancelled: 30 minutes before pickup. */
export const scheduledAutoCancelDeadline = (ride: { scheduledFor?: Stamp }) => {
    const at = scheduledTime(ride);
    return at ? new Date(at.getTime() - SCHEDULED_AUTO_CANCEL_MINUTES * MINUTE_MS) : null;
};

/** Seconds left before the sweep cancels a pending scheduled ride, or null once it's too late. */
export const secondsToScheduledCancel = (
    ride: { status?: string; scheduledFor?: Stamp },
    now: Date
) => {
    if (ride.status !== "pending") return null;
    const deadline = scheduledAutoCancelDeadline(ride);
    if (!deadline) return null;
    const left = Math.ceil((deadline.getTime() - now.getTime()) / 1000);
    return left > 0 ? left : null;
};

/** Whether the pilot may mark an accepted scheduled ride complete (backend enforces it too). */
export const canPilotComplete = (
    ride: { status?: string; scheduledFor?: Stamp },
    now: Date
): boolean => {
    if (ride.status !== "accepted") return false;
    const at = scheduledTime(ride);
    return !!at && at.getTime() <= now.getTime();
};

/**
 * Whether the pilot may end a confirmed scheduled ride. The pilot still has to
 * press Complete — confirmation alone doesn't end it. Ride-now rides have no
 * confirm step, so the dashboard shows Complete as soon as one is accepted;
 * the completion rule in firestore.rules mirrors both cases.
 */
export const rideReadyToComplete = (ride: {
    status: RideRequestStatus;
    userConfirmedAt?: unknown;
    riderConfirmedAt?: unknown;
}) => ride.status === "accepted" && (!!ride.userConfirmedAt || !!ride.riderConfirmedAt);

/**
 * Whether the customer may still cancel. Freely while a ride waits for a pilot
 * (which now stays open until accepted or cancelled), and for one minute after
 * a pilot accepts. A ride now has no confirm tap; its minute simply closes on
 * its own, then only the pilot can close the ride.
 */
export const userCanCancel = (
    ride: {
        status: RideRequestStatus;
        createdAt?: Stamp | null;
        scheduledFor?: Stamp;
        acceptedAt?: { toDate?: () => Date } | null;
        userConfirmedAt?: unknown;
    },
    now: Date
): boolean => {
    if (ride.status === "accepted") {
        // A scheduled ride has no customer cancel window: they can cancel until
        // the pilot completes it. A ride now closes its window after one minute.
        if (scheduledTime(ride)) return true;
        return secondsToConfirm(ride, now) !== null;
    }
    if (ride.status !== "pending") return false;
    const at = scheduledTime(ride);
    return !at || at > now;
};

/** Support mailbox both the ride's Report and Feedback buttons point at. */
export const FEEDBACK_EMAIL = "pumato.feedbacks@gmail.com";

/** A mailto: link prefilled with the ride, so the admin can trace the message. */
export const rideFeedbackUrl = (
    kind: "report" | "feedback",
    ride: { id: string; pickupName: string; dropName: string; fare: number | null | undefined },
    sentAt = new Date()
): string => {
    const subject = kind === "report" ? "Ride report" : "Pumato feedback";
    const body = [
        `Ride id: ${ride.id}`,
        `Route: ${ride.pickupName} → ${ride.dropName}`,
        ...(ride.fare ? [`Fare: ₹${ride.fare}`] : []),
        `Date: ${formatRideTime(sentAt)}`,
        "",
    ].join("\n");
    return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
};

/**
 * A rider's requests: live is scheduled rides that are due, then rides now;
 * later is scheduled rides they can claim ahead.
 */
export const splitRequests = <T extends { scheduledFor?: { toDate: () => Date } }>(
    rideNow: T[],
    upcoming: T[],
    now: Date,
    schedule: RideSchedule
) => {
    const isDue = (r: T) => isDueSoon(scheduledTime(r)!, now, schedule);
    return {
        live: [...upcoming.filter(isDue), ...rideNow],
        later: upcoming.filter((r) => !isDue(r)),
    };
};
