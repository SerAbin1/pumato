/**
 * Pumato Rides decisions for the backend: what the sweep does to a scheduled
 * ride, and who hears about a request. Pure, with no Firebase imports.
 */

import { IST_TIME_ZONE } from "./ist";

const MINUTE_MS = 60_000;

/** An unaccepted scheduled ride is cancelled this long before its pickup time. */
export const SCHEDULED_AUTO_CANCEL_MINUTES = 30;

/** A scheduled ride as the sweep reads it, timestamps already converted. */
export interface SweepRide {
    status: "pending" | "accepted";
    scheduledFor: Date;
}

export type SweepAction = "expire";

/**
 * What the sweep should do to a scheduled ride now, or null.
 *
 * An unaccepted ride is cancelled 30 minutes before pickup: after that there
 * isn't enough time to find and contact a pilot. An accepted ride is locked to
 * its pilot — only they can cancel it or mark it complete.
 */
export function planScheduledRide(ride: SweepRide, now: Date): SweepAction | null {
    if (ride.status !== "pending") return null;
    const deadline = ride.scheduledFor.getTime() - SCHEDULED_AUTO_CANCEL_MINUTES * MINUTE_MS;
    return now.getTime() >= deadline ? "expire" : null;
}

/** Whether a pilot cancellation is urgent enough to page the admins. */
export const isUrgentCancellation = (
    scheduledFor: Date,
    now: Date,
    minutes = SCHEDULED_AUTO_CANCEL_MINUTES
) => now.getTime() >= scheduledFor.getTime() - minutes * MINUTE_MS;

/** Only the pilot can complete a scheduled ride, and not before its pickup time. */
export const canPilotComplete = (scheduledFor: Date, now: Date) =>
    now.getTime() >= scheduledFor.getTime();

export type RidePreference = "any" | "female";

/**
 * Which riders a push goes to: those on the request's campus; `notFemale` skips
 * those a female-only request already reached.
 */
export interface PushAudience {
    campusId: string;
    onlineOnly: boolean;
    gender: "any" | "female" | "notFemale";
}

/**
 * - `new`: a request was just booked.
 * - `widened`: the user dropped the female-rider preference.
 * - `rebroadcast`: the sweep is looking for a rider near a scheduled ride's time.
 *
 * A scheduled ride is far enough off that offline riders hear about it too.
 */
export function pushAudience(
    reason: "new" | "widened" | "rebroadcast",
    ride: { riderPreference?: RidePreference; scheduled?: boolean; campusId: string }
): PushAudience {
    const { campusId } = ride;
    const onlineOnly = reason === "rebroadcast" || !ride.scheduled;
    if (reason === "widened") return { campusId, onlineOnly, gender: "notFemale" };
    return { campusId, onlineOnly, gender: ride.riderPreference === "female" ? "female" : "any" };
}

/** Whether a rider matches a push audience. */
export const inAudience = (rider: { gender?: string }, gender: PushAudience["gender"]) =>
    gender === "any" || (gender === "female") === (rider.gender === "female");

const rideDayFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TIME_ZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
});
const rideTimeFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: IST_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
});

/** "Sun 25 Oct, 4:30 PM", in IST; matches formatRideTime in lib/rides.ts. */
export const formatRideTime = (at: Date) =>
    `${rideDayFormatter.format(at)}, ${rideTimeFormatter.format(at)}`;

/** The notification body for a ride request. */
export function rideRequestBody(ride: {
    pickupName: string;
    dropName: string;
    fare?: number | null;
    scheduledFor?: Date;
    riderPreference?: RidePreference;
    passengers?: number;
}): string {
    return [
        `${ride.pickupName} → ${ride.dropName}`,
        ride.passengers && ride.passengers > 1 ? `${ride.passengers} passengers` : null,
        ride.fare ? `₹${ride.fare}` : null,
        ride.scheduledFor ? formatRideTime(ride.scheduledFor) : null,
        ride.riderPreference === "female" ? "Female pilot requested" : null,
    ]
        .filter(Boolean)
        .join(" · ");
}

interface AcceptedNotificationRide {
    riderName?: string;
    riderRating?: number | null;
    riderPhoneMasked?: string;
    pickupName: string;
    dropName: string;
    fare?: number | null;
    scheduledFor?: Date;
    riderPreference?: RidePreference;
    passengers?: number;
}

/** The user's push when a pilot accepts: named, with a call to action for a scheduled ride. */
export function acceptedNotificationBody(ride: AcceptedNotificationRide): string {
    const pilot = [
        ride.riderName,
        typeof ride.riderRating === "number" ? `${ride.riderRating}★` : null,
        ride.riderPhoneMasked,
    ]
        .filter(Boolean)
        .join(" · ");
    return ride.scheduledFor
        ? `${pilot} accepted your ride ${rideRequestBody(ride)}. Open the app to call ${ride.riderName}.`
        : `${pilot} accepted ${rideRequestBody(ride)}. Confirm within ${USER_CONFIRM_MINUTES} minute or it confirms automatically.`;
}

/** The user's push when the pilot of a scheduled ride cancels it. */
export function pilotCancellationBody(
    ride: { riderName?: string; pickupName: string; dropName: string; scheduledFor?: Date },
    reason: string
): string {
    const when = ride.scheduledFor ? ` · ${formatRideTime(ride.scheduledFor)}` : "";
    return `${ride.riderName ?? "Your pilot"} cancelled ${ride.pickupName} → ${ride.dropName}${when} (${reason}). It's back in the pool.`;
}

interface AvailabilityRider {
    status?: string;
    gender?: string;
    online?: boolean;
    onRide?: boolean;
    campusId?: string;
}

const availabilityKey = (r: AvailabilityRider | undefined) =>
    r?.status === "approved" && r.gender === "female"
        ? `${r.campusId}:${r.online ? (r.onRide ? "onRide" : "online") : "approved"}`
        : "none";

/** Whether a rider doc change can move a campus's female availability flags. */
export const affectsAvailability = (
    before: AvailabilityRider | undefined,
    after: AvailabilityRider | undefined
) => availabilityKey(before) !== availabilityKey(after);

export interface CampusAvailability {
    femaleApproved: boolean;
    femaleOnline: boolean;
}

/**
 * Each campus's flags from its approved female riders; a campus with none is
 * left out. A pilot locked onto a ride isn't available for a new one.
 */
export function availabilityByCampus(
    femaleRiders: { campusId: string; online?: boolean; onRide?: boolean }[]
) {
    const byCampus: Record<string, CampusAvailability> = {};
    for (const { campusId, online, onRide } of femaleRiders) {
        const flags = (byCampus[campusId] ??= { femaleApproved: true, femaleOnline: false });
        if (online && !onRide) flags.femaleOnline = true;
    }
    return byCampus;
}

/** A request may only be taken by an approved, online pilot who isn't on a ride. */
export const isPilotAvailable = (rider: { status?: string; online?: boolean; onRide?: boolean }) =>
    rider.status === "approved" && rider.online === true && rider.onRide !== true;

/** Mirrors RideRatingSchema in lib/schemas/rides.ts. */
const isRating = (value: unknown): value is number =>
    Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 5;

/** The rating to add to a rider's total when a user first rates their ride, or null. */
export function newRating(
    before: Record<string, unknown>,
    after: Record<string, unknown>
): { riderUid: string; rating: number } | null {
    if (before.rating !== undefined || !isRating(after.rating)) return null;
    if (typeof after.riderUid !== "string") return null;
    return { riderUid: after.riderUid, rating: after.rating };
}

// The user's window to cancel after a rider accepts; then it confirms itself.
export const USER_CONFIRM_MINUTES = 1;

/** What the sweep should do to an accepted ride's user confirmation now, or null. */
export function planUserConfirmation(
    ride: { status?: string; acceptedAt?: Date; userConfirmedAt?: Date },
    now: Date
): "confirm" | null {
    if (ride.status !== "accepted" || !ride.acceptedAt || ride.userConfirmedAt) return null;
    return now.getTime() >= ride.acceptedAt.getTime() + USER_CONFIRM_MINUTES * MINUTE_MS
        ? "confirm"
        : null;
}

/** Mirrors PILOT_CANCEL_REASONS in lib/rides.ts: one tap, then a logged reason. */
export const PILOT_CANCEL_REASONS = [
    "Wrong pickup",
    "No-show at pickup",
    "Vehicle problem",
    "Personal emergency",
] as const;

export const isPilotCancelReason = (
    value: unknown
): value is (typeof PILOT_CANCEL_REASONS)[number] =>
    typeof value === "string" && (PILOT_CANCEL_REASONS as readonly string[]).includes(value);

/** The single admin-telegram line written when a pilot hands a ride back. */
export function pilotCancelLog({
    rideId,
    riderName,
    riderUid,
    reason,
    route,
    at,
}: {
    rideId: string;
    riderName: string;
    riderUid: string;
    reason: string;
    route: string;
    at: Date;
}): string {
    return [
        "🛑 Pilot cancelled a ride",
        `Ride: ${rideId} · ${route}`,
        `Pilot: ${riderName} (${riderUid})`,
        `Reason: ${reason}`,
        `At: ${at.toISOString()}`,
    ].join("\n");
}

/** How much a user raised the fare in an update, or null if they didn't. */
export function fareIncrease(
    before: Record<string, unknown>,
    after: Record<string, unknown>
): number | null {
    const from = before.fare;
    const to = after.fare;
    if (typeof to !== "number" || typeof from !== "number" || to <= from) return null;
    return to - from;
}

/** "98******10": enough to recognise the number, not enough to read it. */
export function maskPhone(phone: string): string {
    const digits = phone.replace(/\D/g, "");
    if (digits.length <= 4) return "*".repeat(digits.length);
    return `${digits.slice(0, 2)}${"*".repeat(digits.length - 4)}${digits.slice(-2)}`;
}

/** Mirrors PHONE_PATTERN in lib/schemas/rides.ts. */
const PHONE_PATTERN = /^[0-9]{10}$/;

/** Only a complete, valid rider number is worth copying onto a confirmed ride. */
export function isRevealablePhone(value: unknown): value is string {
    return typeof value === "string" && PHONE_PATTERN.test(value);
}

/**
 * Whether this write confirmed an accepted ride: the user's minute-long window
 * resolved (their tap or the sweep's auto-confirm), or a scheduled rider
 * confirmed. Confirmation reveals the pilot's number but no longer completes
 * the ride — that's the pilot's Complete button. Ride-now rides already carry
 * the pilot's number from acceptance.
 */
export function rideJustConfirmed(
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown> | undefined
): boolean {
    if (!after || after.status !== "accepted") return false;
    return (
        (after.userConfirmedAt !== undefined && before?.userConfirmedAt === undefined) ||
        (after.riderConfirmedAt !== undefined && before?.riderConfirmedAt === undefined)
    );
}

/** Whether a write should make the public completed-ride count refresh. */
export function completionChanged(
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown> | undefined
): boolean {
    return (before?.status === "completed") !== (after?.status === "completed");
}

/** Waitlist sign-ups per campus, leaving out campuses nobody has joined. */
export function waitlistByCampus(
    campuses: readonly string[],
    entries: { campusId?: string }[]
): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const campus of campuses) {
        counts[campus] = entries.filter((e) => e.campusId === campus).length;
    }
    return counts;
}
