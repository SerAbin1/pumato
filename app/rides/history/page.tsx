"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bike, Loader2, Phone, Star } from "lucide-react";
import { useUserAuth } from "@/app/context/UserAuthContext";
import { rateRide, subscribeMyRides } from "@/lib/repositories";
import { MAX_RATING } from "@/lib/schemas/rides";
import {
    formatFare,
    formatRideTime,
    maskPhone,
    rideFeedbackUrl,
    rideStatus,
    rideTime,
    scheduledTime,
    splitMyRides,
} from "@/lib/rides";
import RidesShell from "../components/RidesShell";
import { mainColumn } from "../components/RidesShell";
import Navbar from "@/app/components/Navbar";

function useNow(intervalMs = 1000) {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const id = setInterval(() => setNow(new Date()), intervalMs);
        return () => clearInterval(id);
    }, [intervalMs]);
    return now;
}

export default function RideHistoryPage() {
    const router = useRouter();
    const { user, loading: authLoading } = useUserAuth();
    const [rides, setRides] = useState<any[] | null>(null);
    const now = useNow(1000);

    useEffect(() => {
        if (!user) return;
        return subscribeMyRides(
            user.uid,
            (next) => setRides(next as any[]),
            (error) => console.error("Failed to load ride history:", error),
            200
        );
    }, [user]);

    useEffect(() => {
        if (!authLoading && !user) router.push("/login");
    }, [authLoading, user, router]);

    useEffect(() => {
        if (!user) return;
        let stale = false;
        user.getIdTokenResult(true)
            .then((token) => {
                if (!stale && token.claims.rider === true) router.replace("/pilots/history");
            })
            .catch(() => {});
        return () => {
            stale = true;
        };
    }, [user, router]);

    const past = useMemo(() => (rides ? splitMyRides(rides as any, now).past : []), [rides, now]);

    if (authLoading || (rides === null && !!user)) {
        return (
            <div className="min-h-screen bg-black text-white">
                <Navbar />
                <div className="flex items-center justify-center pt-40">
                    <Loader2 size={40} className="animate-spin text-orange-500" />
                </div>
            </div>
        );
    }

    if (!user) return null;

    return (
        <RidesShell title="Ride history" subtitle="Your past rides on campus.">
            <div className={`${mainColumn} space-y-4`}>
                {past.length === 0 ? (
                    <div className="bg-white/5 border border-white/10 rounded-3xl p-8 text-center">
                        <Bike size={40} className="mx-auto text-gray-700 mb-4" />
                        <p className="text-gray-400 font-medium">
                            You haven&apos;t taken any rides yet.
                        </p>
                        <Link
                            href="/rides"
                            className="inline-flex items-center gap-2 mt-4 bg-orange-600 hover:bg-orange-500 text-white font-bold px-6 py-3 rounded-xl transition-colors"
                        >
                            Book a ride
                        </Link>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {past.map((ride: any) => (
                            <HistoryRideCard key={ride.id} ride={ride} now={now} />
                        ))}
                    </div>
                )}
                <Link
                    href="/rides"
                    className="inline-flex items-center text-gray-400 hover:text-white text-sm font-medium transition-colors"
                >
                    <ArrowLeft size={16} className="mr-2" /> Back to rides
                </Link>
            </div>
        </RidesShell>
    );
}

function HistoryRideCard({ ride, now }: { ride: any; now: Date }) {
    const at = scheduledTime(ride);
    const pilotName = ride.riderName;
    const rawPhone = ride.riderPhone ?? ride.riderPhoneMasked ?? null;
    const phone = rawPhone
        ? String(rawPhone).includes("*")
            ? String(rawPhone)
            : maskPhone(String(rawPhone))
        : null;
    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-2 opacity-90">
            <div className="flex items-start justify-between gap-3">
                <p className="font-bold text-white">
                    {ride.pickupName} → {ride.dropName}
                    {ride.fare !== null && (
                        <span className="text-orange-400"> · {formatFare(ride.fare)}</span>
                    )}
                </p>
                <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border text-gray-400 bg-gray-500/10 border-gray-500/20 shrink-0">
                    {rideStatus(ride)}
                </span>
            </div>
            <p className="text-sm text-gray-400">
                {at ? formatRideTime(at) : `Requested ${formatRideTime(rideTime(ride, now))}`}
            </p>
            {pilotName && (
                <p className="text-sm text-gray-300">
                    Pilot: {pilotName}
                    {ride.riderRating !== undefined && (
                        <span className="ml-2 inline-flex items-center gap-1 text-gray-400">
                            <Star size={12} className="fill-orange-400 text-orange-400" />
                            {ride.riderRating}
                        </span>
                    )}
                </p>
            )}
            {phone && (
                <p className="text-xs text-gray-500">
                    <Phone size={12} className="inline mr-1" />
                    {phone}
                </p>
            )}
            {ride.status === "completed" && ride.riderName && (
                <div className="pt-2 border-t border-white/5">
                    <RatePilot ride={ride} />
                    <div className="flex gap-2 mt-2">
                        <a
                            href={rideFeedbackUrl("report", ride)}
                            className="flex-1 rounded-xl bg-white/10 hover:bg-white/15 py-2 text-sm font-bold text-white text-center transition-all"
                        >
                            Report
                        </a>
                        <a
                            href={rideFeedbackUrl("feedback", ride)}
                            className="flex-1 rounded-xl bg-white/10 hover:bg-white/15 py-2 text-sm font-bold text-white text-center transition-all"
                        >
                            Feedback
                        </a>
                    </div>
                </div>
            )}
        </div>
    );
}

function RatePilot({ ride }: { ride: any }) {
    const [saving, setSaving] = useState<number | null>(null);
    const rate = async (stars: number) => {
        setSaving(stars);
        try {
            await rateRide(ride.id, stars);
        } catch (error) {
            console.error("Couldn't save rating:", error);
        } finally {
            setSaving(null);
        }
    };
    const shown = ride.rating ?? saving ?? 0;
    return (
        <div className="flex items-center justify-between gap-2 text-sm">
            <span className="text-gray-400">
                {ride.rating ? "You rated" : "Rate"} {ride.riderName}
            </span>
            <div className="flex">
                {Array.from({ length: MAX_RATING }, (_, i) => i + 1).map((n) => (
                    <button
                        key={n}
                        onClick={() => void rate(n)}
                        disabled={!!ride.rating || saving !== null}
                        aria-label={`${n} of ${MAX_RATING} stars`}
                        className="p-1 disabled:cursor-default"
                    >
                        <Star
                            size={18}
                            className={
                                n <= shown ? "fill-orange-400 text-orange-400" : "text-gray-600"
                            }
                        />
                    </button>
                ))}
            </div>
        </div>
    );
}
