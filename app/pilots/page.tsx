"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import {
    BellOff,
    BellRing,
    CalendarClock,
    Check,
    CheckCheck,
    CheckCircle2,
    History,
    Loader2,
    MapPin,
    Phone,
    Power,
    Star,
    Users,
} from "lucide-react";
import { useUserAuth } from "@/app/context/UserAuthContext";
import { useFcmToken } from "@/app/hooks/useFcmToken";
import {
    averageRating,
    canPilotComplete,
    DEFAULT_RIDE_SCHEDULE,
    formatFare,
    formatRideTime,
    isOnRide,
    occupiesRider,
    passengersLabel,
    pickupAccuracyLabel,
    pickupMapsUrl,
    PILOT_CANCEL_REASONS,
    scheduledTime,
    SCHEDULED_AUTO_CANCEL_MINUTES,
    secondsToCancelAfterAccept,
    secondsToScheduledCancel,
    splitRequests,
} from "@/lib/rides";
import { pilotCancelRide, pilotCompleteRide } from "@/lib/functions";
import {
    addSyncedRides,
    completedRidesKey,
    EMPTY_COMPLETED_RIDES,
    formatWeek,
    parseCompletedRides,
    toCompletedRide,
    weeklyEarnings,
} from "@/lib/riderRides";
import {
    acceptRide,
    completeRide,
    cancelRideByPilot,
    completeRideByPilot,
    confirmRide,
    fetchRiderCompletedRides,
    fetchRidesSettings,
    RIDE_TAKEN,
    setRiderOnline,
    subscribeRider,
    subscribeRiderCompletedRides,
    subscribePendingRides,
    subscribeRiderRides,
    subscribeUpcomingRides,
} from "@/lib/repositories";
import type { ReactNode } from "react";
import type { FirebaseError } from "firebase/app";
import type { Unsubscribe } from "firebase/firestore";
import type { User } from "firebase/auth";
import type {
    CompletedRide,
    CompletedRidesCache,
    RidePreference,
    RideRequest,
    Rider,
    RideSchedule,
} from "@/lib/types";
import { isIOS, unblockSteps, homeScreenSteps } from "@/lib/notificationHelp";
import AuthCard from "../rides/components/AuthCard";
import ConfirmModal from "../components/ConfirmModal";
import RidesShell, { mainColumn, sideColumn, Steps } from "../rides/components/RidesShell";
import { CountdownTimer } from "../rides/components/CountdownTimer";
import { cardClass, primaryButton, secondaryButton } from "../rides/styles";

const NOT_A_PILOT: Record<string, { title: string; body: string; cta: string }> = {
    none: {
        title: "You're not a pilot yet",
        body: "Apply to become a Pumato pilot to start getting ride requests.",
        cta: "Apply to ride",
    },
    pending: {
        title: "Application under review",
        body: "We'll verify your details soon. You can check or edit your application.",
        cta: "View my application",
    },
    rejected: {
        title: "Application not approved",
        body: "Check your details and apply again.",
        cta: "Apply again",
    },
    revoked: {
        title: "Pilot access removed",
        body: "Please contact the Pumato team.",
        cta: "View my application",
    },
};

const formatRequested = (r: RideRequest) =>
    r.createdAt?.toDate?.().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) ?? "";

const formatClock = (at: Date) => at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const rowClass = "bg-black/30 border border-white/5 rounded-xl p-4 space-y-3";
const badgeClass = "inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold";

type RidesSubscription = (
    onChange: (rides: RideRequest[]) => void,
    onError: (error: Error) => void
) => Unsubscribe;

/** Live rides from a repository subscription; pass a memoised one so it subscribes once. */
function useRides(subscribe: RidesSubscription) {
    const [rides, setRides] = useState<RideRequest[] | null>(null);
    useEffect(
        () =>
            subscribe(setRides, (error) => {
                console.error("Failed to load ride requests:", error);
                toast.error("Couldn't load ride requests. Please refresh.");
            }),
        [subscribe]
    );
    return rides;
}

/** The current time, ticking so scheduled rides move into "due" without a refresh. */
function useNow(intervalMs = 30_000) {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const id = setInterval(() => setNow(new Date()), intervalMs);
        return () => clearInterval(id);
    }, [intervalMs]);
    return now;
}

/**
 * The rider's completed rides: the browser's copy at once, then only the rides
 * completed since it was saved. The live listener below keeps earnings and
 * history current as the pilot marks rides complete.
 */
const FINISHED_RIDES_WINDOW_MS = 7 * 60 * 60 * 1000;

function useCompletedRides(uid: string) {
    const [cache, setCache] = useState<CompletedRidesCache | null>(null);

    const update = useCallback(
        (change: (cache: CompletedRidesCache) => CompletedRidesCache) =>
            setCache((prev) => {
                const next = change(prev ?? EMPTY_COMPLETED_RIDES);
                try {
                    localStorage.setItem(completedRidesKey(uid), JSON.stringify(next));
                } catch {
                    // Not saving it only costs a fuller fetch next visit.
                }
                return next;
            }),
        [uid]
    );

    useEffect(() => {
        let saved = EMPTY_COMPLETED_RIDES;
        try {
            saved = parseCompletedRides(localStorage.getItem(completedRidesKey(uid)));
        } catch {
            // Storage unavailable: fetch the latest rides instead.
        }
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setCache(saved);
        let stale = false;
        fetchRiderCompletedRides(uid, saved.syncedTo)
            .then((rides) => {
                if (stale) return;
                // A completed ride always carries completedAt.
                const fetched = rides
                    .filter((r) => r.completedAt)
                    .map((r) => toCompletedRide({ ...r, completedAt: r.completedAt }));
                update((c) => addSyncedRides(c, fetched));
            })
            .catch((error) => console.error("Failed to load completed rides:", error));
        return () => {
            stale = true;
        };
    }, [uid, update]);

    // Finished rides arrive as the pilot completes them; keeping only the last
    // few means the dashboard pays for its updates, not its history.
    useEffect(
        () =>
            subscribeRiderCompletedRides(
                uid,
                10,
                (rides) => {
                    update((c) =>
                        addSyncedRides(
                            c,
                            rides
                                .filter((r) => r.completedAt)
                                .map((r) => toCompletedRide({ ...r, completedAt: r.completedAt }))
                        )
                    );
                },
                (error) => console.error("Failed to watch completed rides:", error)
            ),
        [uid, update]
    );

    /** Rides completed in the last few hours, for the faded rows on the ride list. */
    const recent = useCallback(
        (now: Date) =>
            (cache?.rides ?? []).filter(
                (r) =>
                    r.completedAt >= now.getTime() - FINISHED_RIDES_WINDOW_MS &&
                    r.completedAt <= now.getTime() + 60_000
            ),
        [cache]
    );

    return { rides: cache?.rides ?? null, recent };
}

/** Route, fare, and for a scheduled or female-preference ride, a badge saying so. */
function RideSummary({ ride, detail }: { ride: RideRequest; detail?: ReactNode }) {
    const at = scheduledTime(ride);
    const passengers = passengersLabel(ride.passengers);
    return (
        <div className="space-y-1">
            <p className="font-bold text-white">
                {ride.pickupName} → {ride.dropName}
                {ride.fare !== null && (
                    <span className="text-orange-400"> · {formatFare(ride.fare)}</span>
                )}
            </p>
            {(at || passengers || ride.riderPreference === "female") && (
                <div className="flex flex-wrap gap-1">
                    {passengers && (
                        <span className={`${badgeClass} bg-white/10 text-gray-200`}>
                            <Users size={12} /> {passengers}
                        </span>
                    )}
                    {at && (
                        <span className={`${badgeClass} bg-sky-500/15 text-sky-300`}>
                            <CalendarClock size={12} /> {formatRideTime(at)}
                        </span>
                    )}
                    {ride.riderPreference === "female" && (
                        <span className={`${badgeClass} bg-pink-500/15 text-pink-300`}>
                            Female pilot requested
                        </span>
                    )}
                </div>
            )}
            {detail && <p className="text-sm text-gray-400">{detail}</p>}
        </div>
    );
}

/** One of the rider's finished rides: the ride list's settled rows, kept from the browser's copy. */
function FinishedRow({ ride }: { ride: CompletedRide }) {
    return (
        <div className="bg-black/30 border border-white/5 rounded-xl p-4 opacity-60">
            <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-white">
                    {ride.pickupName} → {ride.dropName}
                    {ride.fare !== null && (
                        <span className="text-orange-400"> · {formatFare(ride.fare)}</span>
                    )}
                </p>
                <span className={`${badgeClass} bg-green-500/15 text-green-300`}>Completed</span>
            </div>
            <div className="space-y-1">
                <p className="text-sm text-gray-400">
                    {ride.guestName} · {formatRideTime(new Date(ride.completedAt))}
                </p>
                {ride.phone && (
                    <a
                        href={`tel:${ride.phone}`}
                        className="text-xs text-orange-300 hover:text-orange-400"
                    >
                        <Phone size={14} /> Call {ride.guestName} · {ride.phone}
                    </a>
                )}
            </div>
        </div>
    );
}

/** Rides this pilot accepted and hasn't finished: contact, complete and cancel. */
function MyRides({
    rides,
    finished,
    schedule,
    riderUid,
    now,
}: {
    rides: RideRequest[] | null;
    // Completed rides of the last few hours, from the browser's cache.
    finished: CompletedRide[];
    schedule: RideSchedule;
    riderUid: string;
    now: Date;
}) {
    const [busy, setBusy] = useState<string | null>(null);
    const [completing, setCompleting] = useState<RideRequest | null>(null);
    const [cancelling, setCancelling] = useState<RideRequest | null>(null);

    const act = async (id: string, action: () => Promise<void>, failure: string) => {
        setBusy(id);
        try {
            await action();
        } catch (error) {
            console.error(failure, error);
            toast.error(`${failure} Please try again.`);
        } finally {
            setBusy(null);
        }
    };

    if (rides === null) return null;
    if (!rides.length && !finished.length) return null;
    // Rides now first, then scheduled rides soonest first.
    const sorted = [...rides].sort(
        (a, b) => (scheduledTime(a)?.getTime() ?? 0) - (scheduledTime(b)?.getTime() ?? 0)
    );
    const settled = [...finished].sort((a, b) => b.completedAt - a.completedAt);
    return (
        <div className={cardClass}>
            <h2 className="font-black">Your rides</h2>
            {sorted.map((r) => {
                const asked = r.confirmRequestedAt?.toDate?.() as Date | undefined;
                const needsConfirm = !!asked && !r.riderConfirmedAt;
                // The customer has a minute to change their mind; no confirmation
                // is needed from either side to keep the ride going.
                const secondsLeft = secondsToCancelAfterAccept(r, now);
                return (
                    <div key={r.id} className={rowClass}>
                        <RideSummary
                            ride={r}
                            detail={
                                <>
                                    {r.name} · requested {formatRequested(r)}
                                    {r.riderConfirmedAt && (
                                        <span className="text-green-400"> · Confirmed</span>
                                    )}
                                </>
                            }
                        />
                        {needsConfirm && (
                            <div className="space-y-2">
                                <p className="text-sm text-orange-300">
                                    Confirm by{" "}
                                    {formatClock(
                                        new Date(asked.getTime() + schedule.confirmMinutes * 60_000)
                                    )}{" "}
                                    or this ride goes to other pilots.
                                </p>
                                <button
                                    onClick={() =>
                                        act(
                                            r.id,
                                            () => confirmRide(r.id),
                                            "Couldn't confirm the ride."
                                        )
                                    }
                                    disabled={busy === r.id}
                                    className={primaryButton}
                                >
                                    <CheckCheck size={20} /> Confirm ride
                                </button>
                            </div>
                        )}
                        {r.status === "accepted" && (
                            <>
                                <a
                                    href={`tel:${r.phone}`}
                                    className={scheduledTime(r) ? secondaryButton : primaryButton}
                                >
                                    <Phone size={18} /> Call{" "}
                                    {scheduledTime(r) ? r.phone : (r.name ?? "customer")}
                                </a>
                                {scheduledTime(r) && r.riderConfirmedAt && (
                                    <p className="text-xs text-emerald-300 text-center">
                                        Ride confirmed
                                    </p>
                                )}
                                {(scheduledTime(r) ? canPilotComplete(r, now) : true) && (
                                    <button
                                        onClick={() => setCompleting(r)}
                                        disabled={busy === r.id}
                                        className={
                                            scheduledTime(r) ? primaryButton : secondaryButton
                                        }
                                    >
                                        <CheckCircle2 size={18} /> Ride complete
                                    </button>
                                )}
                                {scheduledTime(r) && !canPilotComplete(r, now) && (
                                    <p className="text-xs text-gray-500 text-center">
                                        Unlocks at the pickup time (
                                        {formatRideTime(scheduledTime(r)!)})
                                    </p>
                                )}
                                {!scheduledTime(r) && secondsLeft !== null && (
                                    <p className="text-xs text-gray-500 text-center">
                                        Customer can cancel for {secondsLeft}s
                                    </p>
                                )}
                                {cancelling?.id === r.id ? (
                                    <div className="space-y-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3">
                                        <p className="text-xs font-bold text-red-200">
                                            Why are you cancelling? One tap sends it back to the
                                            pool.
                                        </p>
                                        <div className="flex flex-wrap gap-2">
                                            {PILOT_CANCEL_REASONS.map((reason) => (
                                                <button
                                                    key={reason}
                                                    onClick={() =>
                                                        act(
                                                            r.id,
                                                            async () => {
                                                                if (scheduledTime(r)) {
                                                                    // The callable also logs the
                                                                    // cancellation and pages admins
                                                                    // when pickup is within 30 min.
                                                                    await pilotCancelRide({
                                                                        requestId: r.id,
                                                                        reason,
                                                                    });
                                                                } else {
                                                                    await cancelRideByPilot(
                                                                        r.id,
                                                                        riderUid,
                                                                        reason
                                                                    );
                                                                }
                                                                setCancelling(null);
                                                            },
                                                            "Couldn't cancel the ride."
                                                        )
                                                    }
                                                    disabled={busy === r.id}
                                                    className="rounded-lg bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-bold text-gray-200"
                                                >
                                                    {reason}
                                                </button>
                                            ))}
                                        </div>
                                        <button
                                            onClick={() => setCancelling(null)}
                                            className="text-xs text-gray-400 hover:text-white"
                                        >
                                            Keep the ride
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        onClick={() => setCancelling(r)}
                                        className="w-full text-xs text-gray-500 hover:text-red-400"
                                    >
                                        Can&apos;t do this ride? Cancel
                                    </button>
                                )}
                            </>
                        )}
                        {r.pickupLocation && (
                            <a
                                href={pickupMapsUrl(r.pickupLocation)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={secondaryButton}
                            >
                                <MapPin size={18} /> Open pickup pin (
                                {pickupAccuracyLabel(r.pickupLocation.accuracy)})
                            </a>
                        )}
                    </div>
                );
            })}
            {settled.map((r) => (
                <FinishedRow key={r.id} ride={r} />
            ))}
            <ConfirmModal
                isOpen={completing !== null}
                onClose={() => setCompleting(null)}
                onConfirm={() => {
                    const ride = completing;
                    setCompleting(null);
                    if (ride) {
                        void act(
                            ride.id,
                            async () => {
                                if (scheduledTime(ride)) {
                                    // Server-enforced: not before the pickup time.
                                    await pilotCompleteRide({ requestId: ride.id });
                                } else {
                                    await completeRideByPilot(ride.id, riderUid);
                                }
                            },
                            "Couldn't complete the ride."
                        );
                    }
                }}
                title={completing && scheduledTime(completing) ? "Are you sure?" : "Ride Completed"}
                message={
                    completing && scheduledTime(completing)
                        ? "Mark this scheduled ride complete? The customer will see it as finished."
                        : "Mark this ride as finished? The customer will be able to rate you and you'll go back online."
                }
                confirmLabel={
                    completing && scheduledTime(completing) ? "Mark complete" : "Ride Completed"
                }
                cancelLabel="Not yet"
                isDanger={false}
            />
        </div>
    );
}

type RequestsTab = "live" | "scheduled";

const tabClass = (active: boolean) =>
    `flex-1 py-2 rounded-xl text-sm font-bold transition-all ${
        active ? "bg-orange-600 text-white" : "text-gray-400 hover:text-white"
    }`;

/**
 * Pending requests in two tabs. Live: rides now, only while online. Scheduled:
 * rides to claim ahead, which any approved pilot can accept, even while offline.
 */
function RideRequests({
    rider,
    online,
    hasActiveRide,
    onRide,
    schedule,
    now,
}: {
    rider: Rider;
    online: boolean;
    // null while the rider's own rides are still loading
    hasActiveRide: boolean | null;
    onRide: boolean;
    schedule: RideSchedule;
    now: Date;
}) {
    // Riders see their campus's requests, female riders also female-preference ones;
    // the rules refuse anything wider.
    const { campusId } = rider;
    const preferences = useMemo<RidePreference[]>(
        () => (rider.gender === "female" ? ["any", "female"] : ["any"]),
        [rider.gender]
    );
    const rideNow = useRides(
        useCallback<RidesSubscription>(
            (onChange, onError) => {
                if (online) return subscribePendingRides(campusId, preferences, onChange, onError);
                onChange([]);
                return () => {};
            },
            [online, campusId, preferences]
        )
    );
    const upcoming = useRides(
        useCallback<RidesSubscription>(
            (onChange, onError) => subscribeUpcomingRides(campusId, preferences, onChange, onError),
            [campusId, preferences]
        )
    );
    const [chosenTab, setTab] = useState<RequestsTab | null>(null);
    const tab = chosenTab ?? (online ? "live" : "scheduled");
    const [accepting, setAccepting] = useState<string | null>(null);

    const accept = async (ride: RideRequest) => {
        setAccepting(ride.id);
        try {
            await acceptRide(ride.id, { uid: rider.uid, name: rider.name });
            toast.success(
                scheduledTime(ride)
                    ? "Ride accepted. Call the customer from Your rides."
                    : "Ride accepted. You're ON RIDE — call the user now."
            );
        } catch (error) {
            // Once another rider has it, the request is no longer readable to us.
            const taken =
                (error as Error).message === RIDE_TAKEN ||
                (error as FirebaseError).code === "permission-denied";
            if (!taken) console.error("Failed to accept ride:", error);
            toast.error(
                taken ? "Someone else just took this ride." : "Couldn't accept. Please try again."
            );
        } finally {
            setAccepting(null);
        }
    };

    const loaded = rideNow !== null && upcoming !== null;
    const { live, later } = loaded
        ? splitRequests(rideNow, upcoming, now, schedule)
        : { live: [], later: [] };

    const row = (r: RideRequest, blocked: boolean) => (
        <div key={r.id} className={rowClass}>
            <RideSummary ride={r} detail={scheduledTime(r) ? null : formatRequested(r)} />
            <div className="flex justify-center">
                {/* Scheduled rides expire 30 min before pickup; ride nows stay open. */}
                <CountdownTimer
                    secondsLeft={scheduledTime(r) ? secondsToScheduledCancel(r, now) : null}
                    totalSeconds={SCHEDULED_AUTO_CANCEL_MINUTES * 60}
                    size={72}
                />
            </div>
            <button
                onClick={() => accept(r)}
                disabled={accepting !== null || blocked || onRide}
                className={primaryButton}
            >
                {accepting === r.id ? (
                    <Loader2 size={20} className="animate-spin" />
                ) : (
                    <Check size={20} />
                )}
                Accept
            </button>
        </div>
    );

    let list;
    if (!loaded) {
        list = (
            <div className="flex justify-center py-8">
                <Loader2 size={24} className="animate-spin text-gray-500" />
            </div>
        );
    } else if (tab === "live") {
        list = !online ? (
            <p className="text-center text-sm text-gray-500 py-8">
                Go online to see live ride requests.
            </p>
        ) : live.length === 0 ? (
            <p className="text-center text-sm text-gray-500 py-8">
                No ride requests right now. We&apos;ll notify you when one comes in.
            </p>
        ) : (
            <>
                {onRide && (
                    <p className="text-center text-sm text-orange-300">
                        You&apos;re ON RIDE. Complete or cancel it before taking another.
                    </p>
                )}
                {live.map((r) => row(r, hasActiveRide !== false || onRide))}
            </>
        );
    } else {
        list =
            later.length === 0 ? (
                <p className="text-center text-sm text-gray-500 py-8">
                    No scheduled rides to claim right now.
                </p>
            ) : (
                <>
                    <p className="text-xs text-gray-500">
                        Claim one ahead — you can accept even while offline. The first tap gets it.
                    </p>
                    {later.map((r) => row(r, hasActiveRide !== false || onRide))}
                </>
            );
    }

    return (
        <div className="space-y-4">
            <div className="flex gap-1 bg-black/30 border border-white/5 rounded-2xl p-1">
                <button onClick={() => setTab("live")} className={tabClass(tab === "live")}>
                    Live requests
                </button>
                <button
                    onClick={() => setTab("scheduled")}
                    className={tabClass(tab === "scheduled")}
                >
                    Scheduled{loaded && ` (${later.length})`}
                </button>
            </div>
            <div className="space-y-2">{list}</div>
            <p className="text-xs text-gray-500 text-center">
                Showing requests booked on {campusId}. Ask the Pumato team to change your campus.
            </p>
            {!online && (
                <p className="text-xs text-gray-500 text-center">
                    While you&apos;re offline, you only see scheduled requests.
                </p>
            )}
        </div>
    );
}

function Stat({ value, label }: { value: ReactNode; label: string }) {
    return (
        <div className="bg-black/30 border border-white/5 rounded-xl p-4">
            <p className="text-2xl font-black text-white">{value}</p>
            <p className="text-xs text-gray-500">{label}</p>
        </div>
    );
}

/** This week's earnings from the cached completed rides, and the full history behind them. */
function Earnings({
    rides,
    rider,
    now,
}: {
    rides: CompletedRide[] | null;
    rider: Rider;
    now: Date;
}) {
    const [showHistory, setShowHistory] = useState(false);
    if (rides === null) return null;
    const { total, count, unpriced } = weeklyEarnings(rides, now);
    const rating = averageRating(rider);
    const ratings = rider.ratingCount ?? 0;
    return (
        <div className={cardClass}>
            <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-black">This week</h2>
                <p className="text-xs text-gray-500">{formatWeek(now)}</p>
            </div>
            {/* Earnings are this week's; the rating is all time. */}
            <div className="grid grid-cols-3 gap-3">
                <Stat
                    value={<span className="text-orange-400">{formatFare(total)}</span>}
                    label="Earned"
                />
                <Stat value={count} label="Completed rides" />
                <Stat
                    value={
                        rating === null ? (
                            "–"
                        ) : (
                            <span className="inline-flex items-center gap-1">
                                <Star size={18} className="fill-orange-400 text-orange-400" />
                                {rating}
                            </span>
                        )
                    }
                    label={
                        ratings === 0
                            ? "No ratings yet"
                            : `${ratings} rating${ratings === 1 ? "" : "s"}, all time`
                    }
                />
            </div>
            {unpriced > 0 && (
                <p className="text-xs text-gray-500">
                    {unpriced === 1 ? "1 ride" : `${unpriced} rides`} on routes without a set fare
                    {unpriced === 1 ? " isn't" : " aren't"} in the total.
                </p>
            )}
            <button onClick={() => setShowHistory(!showHistory)} className={secondaryButton}>
                <History size={18} /> {showHistory ? "Hide history" : "View history"}
            </button>
            {showHistory &&
                (rides.length === 0 ? (
                    <p className="text-center text-sm text-gray-500">No completed rides yet.</p>
                ) : (
                    <div className="space-y-2 max-h-96 overflow-y-auto">
                        {rides.map((r) => (
                            <div
                                key={r.id}
                                className="bg-black/30 border border-white/5 rounded-xl p-3 text-sm"
                            >
                                <p className="font-bold text-white">
                                    {r.pickupName} → {r.dropName}
                                    {r.fare !== null && (
                                        <span className="text-orange-400">
                                            {" "}
                                            · {formatFare(r.fare)}
                                        </span>
                                    )}
                                </p>
                                <p className="text-gray-500">
                                    {r.guestName} · {formatRideTime(new Date(r.completedAt))}
                                </p>
                            </div>
                        ))}
                    </div>
                ))}
        </div>
    );
}

/** iPhones only allow web push for sites added to the home screen and opened from there. */
const needsHomeScreen = () =>
    isIOS(navigator.userAgent, navigator.maxTouchPoints) &&
    !window.matchMedia("(display-mode: standalone)").matches;

/**
 * Tells the rider when they won't get ride notifications, and how to fix it.
 * Allowing them again in the browser's settings is picked up without a reload.
 */
function NotificationNotice({
    permission,
    request,
}: {
    permission: NotificationPermission | "unsupported" | null;
    request: () => Promise<void>;
}) {
    const [homeScreen] = useState(needsHomeScreen);

    useEffect(() => {
        if (permission !== "denied") return;
        let status: PermissionStatus | undefined;
        // Re-reads the permission and, once allowed, registers this device.
        const recheck = () => void request();
        navigator.permissions
            ?.query({ name: "notifications" })
            .then((s) => {
                status = s;
                s.addEventListener("change", recheck);
            })
            // Some browsers can't report it; the rider just reloads after allowing.
            .catch(() => {});
        return () => status?.removeEventListener("change", recheck);
    }, [permission, request]);

    let message: ReactNode = null;
    if (homeScreen) {
        message = (
            <>
                On iPhone, notifications only work in Safari and only for Pumato added to your home
                screen — a browser tab can&apos;t show them, so you won&apos;t hear about new
                requests here. Check this page now and then.
                <span className="block mt-2 text-orange-200/70">
                    {homeScreenSteps(navigator.userAgent, navigator.maxTouchPoints)}
                </span>
            </>
        );
    } else if (permission === "unsupported") {
        message = "This browser can't show notifications. Keep this page open to see new requests.";
    } else if (permission === "denied") {
        message = (
            <>
                Notifications are blocked, so you&apos;ll miss new requests.
                <span className="block mt-2 text-orange-200/70">
                    {unblockSteps(navigator.userAgent, navigator.maxTouchPoints)}
                </span>
            </>
        );
    } else if (permission === "default") {
        message = (
            <>
                Turn on notifications to hear about new ride requests.
                <button
                    onClick={() => void request()}
                    className="mt-3 w-full flex items-center justify-center gap-2 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold"
                >
                    <BellRing size={16} /> Turn on notifications
                </button>
            </>
        );
    }

    if (!message) return null;
    return (
        <div className="flex gap-3 text-sm text-orange-200 bg-orange-500/10 border border-orange-500/30 rounded-2xl p-4">
            <BellOff size={18} className="shrink-0 text-orange-400 mt-0.5" />
            <div className="min-w-0 flex-1">{message}</div>
        </div>
    );
}

function Dashboard({ user, rider }: { user: User; rider: Rider }) {
    // From the live rider doc, so it also follows a switch made on another device.
    const online = rider.online === true;
    const lockedOnRide = isOnRide(rider);
    const [busy, setBusy] = useState(false);
    const { permission, request } = useFcmToken(user);
    const completed = useCompletedRides(user.uid);
    const [schedule, setSchedule] = useState(DEFAULT_RIDE_SCHEDULE);
    // Ticks every second so the customer's cancel/confirm countdown runs smoothly.
    const now = useNow(1000);
    const myRides = useRides(
        useCallback<RidesSubscription>(
            (onChange, onError) => subscribeRiderRides(user.uid, onChange, onError),
            [user.uid]
        )
    );
    // A rider takes one ride at a time; unknown until their rides load.
    const hasActiveRide =
        myRides === null ? null : myRides.some((r) => occupiesRider(r, now, schedule));

    useEffect(() => {
        fetchRidesSettings()
            .then((s) => setSchedule(s.schedule))
            .catch((error) => console.error("Failed to load rides settings:", error));
    }, []);

    const toggleOnline = async () => {
        setBusy(true);
        try {
            await setRiderOnline(user.uid, !online);
        } catch (error) {
            console.error("Failed to change online status:", error);
            toast.error("Couldn't change your status. Please try again.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            {/* On phones the cards join the shell grid so This week can drop below ride requests. */}
            <div className={`${sideColumn} contents lg:block lg:space-y-4`}>
                <NotificationNotice permission={permission} request={request} />
                <div className={cardClass}>
                    <div className="flex items-center gap-3">
                        <span
                            className={`w-3 h-3 rounded-full ${lockedOnRide ? "bg-orange-400" : online ? "bg-green-400" : "bg-gray-600"}`}
                        />
                        <div>
                            <h2 className="font-black">
                                {lockedOnRide
                                    ? "You're ON RIDE"
                                    : online
                                      ? "You're online"
                                      : "You're offline"}
                            </h2>
                            <p className="text-xs text-gray-500">
                                {lockedOnRide
                                    ? "Finish this ride with Complete or Cancel, then you're live again."
                                    : online
                                      ? "You'll be notified of new ride requests."
                                      : "Go online to start getting ride requests."}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={toggleOnline}
                        disabled={busy || lockedOnRide}
                        className={online ? secondaryButton : primaryButton}
                    >
                        {busy ? (
                            <Loader2 size={20} className="animate-spin" />
                        ) : (
                            <Power size={20} />
                        )}
                        {lockedOnRide ? "On ride" : online ? "Go offline" : "Go online"}
                    </button>
                </div>

                <MyRides
                    rides={myRides}
                    finished={completed.recent(now)}
                    schedule={schedule}
                    riderUid={user.uid}
                    now={now}
                />
                <div className="max-lg:order-last">
                    <Earnings rides={completed.rides} rider={rider} now={now} />
                </div>
            </div>

            <div className={`${mainColumn} ${cardClass}`}>
                <h2 className="font-black">Ride requests</h2>
                <RideRequests
                    rider={rider}
                    online={online}
                    hasActiveRide={hasActiveRide}
                    onRide={lockedOnRide}
                    schedule={schedule}
                    now={now}
                />
            </div>
        </>
    );
}

export default function PilotDashboardPage() {
    const { user, loading } = useUserAuth();
    // undefined = still loading; null = hasn't applied
    const [rider, setRider] = useState<Rider | null | undefined>(undefined);
    // undefined = still checking
    const [isPilotClaim, setIsPilotClaim] = useState<boolean | undefined>(undefined);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setRider(undefined);
        setIsPilotClaim(undefined);
        if (!user) return;
        let stale = false;
        // Force-refresh so a freshly approved (or revoked) rider sees it.
        user.getIdTokenResult(true)
            .then((token) => !stale && setIsPilotClaim(token.claims.rider === true))
            .catch((error) => {
                console.error("Failed to check rider access:", error);
                toast.error("Couldn't load your pilot profile. Please refresh.");
            });
        // Live, so a new rating or an online switch elsewhere shows without a reload.
        const unsubscribe = subscribeRider(user.uid, setRider, (error) => {
            console.error("Failed to load rider:", error);
            toast.error("Couldn't load your pilot profile. Please refresh.");
        });
        return () => {
            stale = true;
            unsubscribe();
        };
    }, [user]);

    const isLoading = loading || (user && (rider === undefined || isPilotClaim === undefined));
    const showDashboard = !isLoading && user && rider?.status === "approved" && isPilotClaim;

    let content;
    if (isLoading) {
        content = (
            <div className={`${mainColumn} flex justify-center py-12`}>
                <Loader2 size={28} className="animate-spin text-gray-500" />
            </div>
        );
    } else if (!user) {
        content = (
            <div className={mainColumn}>
                <AuthCard />
            </div>
        );
    } else if (showDashboard && rider) {
        content = <Dashboard user={user} rider={rider} />;
    } else {
        const copy = NOT_A_PILOT[rider?.status ?? "none"] ?? NOT_A_PILOT.none;
        content = (
            <div className={`${mainColumn} ${cardClass} text-center`}>
                <h2 className="text-xl font-black">{copy.title}</h2>
                <p className="text-sm text-gray-400">{copy.body}</p>
                <Link href="/rides/register" className={primaryButton}>
                    {copy.cta}
                </Link>
            </div>
        );
    }

    return (
        <RidesShell title="Pilot dashboard" subtitle="Pumato Rides">
            {content}
            {/* The dashboard fills both columns itself; other states explain riding. */}
            {!showDashboard && (
                <Steps
                    title="How riding works"
                    steps={[
                        "Go online for rides now; scheduled rides reach you even when you're offline.",
                        "The first pilot to accept gets the ride — the transaction locks it to you. A ride now puts you ON RIDE until you close it.",
                        "Call the customer from your dashboard whenever you're ready.",
                        "Can't make it? Cancel with a quick reason; it goes back to the pool.",
                        "For a scheduled ride, tap Ride complete from the pickup time to finish it.",
                    ]}
                />
            )}
        </RidesShell>
    );
}
