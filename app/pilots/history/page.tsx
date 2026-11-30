"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bike, Loader2, Phone } from "lucide-react";
import { useUserAuth } from "@/app/context/UserAuthContext";
import { subscribeRider, subscribeRiderCompletedRides } from "@/lib/repositories";
import { formatFare, formatRideTime, maskPhone } from "@/lib/rides";
import RidesShell from "../../rides/components/RidesShell";
import { mainColumn } from "../../rides/components/RidesShell";
import Navbar from "@/app/components/Navbar";
import { cardClass, primaryButton } from "../../rides/styles";

export default function PilotHistoryPage() {
    const router = useRouter();
    const { user, loading: authLoading } = useUserAuth();
    const [rider, setRider] = useState<any>(undefined);
    const [isPilotClaim, setIsPilotClaim] = useState<boolean | undefined>(undefined);
    const [rides, setRides] = useState<any[] | null>(null);

    useEffect(() => {
        if (!user) return;
        let stale = false;
        user.getIdTokenResult(true)
            .then((token) => !stale && setIsPilotClaim(token.claims.rider === true))
            .catch(() => {});
        const unsubscribe = subscribeRider(user.uid, setRider, (error) =>
            console.error("Failed to load rider:", error)
        );
        return () => {
            stale = true;
            unsubscribe();
        };
    }, [user]);

    useEffect(() => {
        if (!user) return;
        return subscribeRiderCompletedRides(
            user.uid,
            200,
            (next) => setRides(next as any[]),
            (error) => console.error("Failed to load ride history:", error)
        );
    }, [user]);

    useEffect(() => {
        if (!authLoading && !user) router.push("/login");
    }, [authLoading, user, router]);

    const isLoading =
        authLoading || (user !== null && (rider === undefined || isPilotClaim === undefined));
    const showHistory = !isLoading && user && rider?.status === "approved" && isPilotClaim;

    if (isLoading) {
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

    if (!showHistory) {
        return (
            <RidesShell title="Ride history" subtitle="Your completed rides.">
                <div className={`${mainColumn} ${cardClass} text-center`}>
                    <h2 className="text-xl font-black">
                        {rider?.status === "pending"
                            ? "Application under review"
                            : "You're not a pilot yet"}
                    </h2>
                    <p className="text-sm text-gray-400 mt-2">
                        Pilot access is required to view this history.
                    </p>
                    <Link href="/rides/register" className={primaryButton + " mt-4"}>
                        Apply to ride
                    </Link>
                </div>
            </RidesShell>
        );
    }

    const sorted = [...(rides ?? [])].sort(
        (a, b) =>
            (b.completedAt?.toMillis?.() ?? b.completedAt ?? 0) -
            (a.completedAt?.toMillis?.() ?? a.completedAt ?? 0)
    );

    return (
        <RidesShell title="Ride history" subtitle="Your completed rides.">
            <div className={`${mainColumn} space-y-4`}>
                {sorted.length === 0 ? (
                    <div className="bg-white/5 border border-white/10 rounded-3xl p-8 text-center">
                        <Bike size={40} className="mx-auto text-gray-700 mb-4" />
                        <p className="text-gray-400 font-medium">No completed rides yet.</p>
                        <Link
                            href="/pilots"
                            className="inline-flex items-center gap-2 mt-4 bg-orange-600 hover:bg-orange-500 text-white font-bold px-6 py-3 rounded-xl transition-colors"
                        >
                            Back to dashboard
                        </Link>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {sorted.map((ride: any) => (
                            <PilotHistoryRow key={ride.id} ride={ride} />
                        ))}
                    </div>
                )}
                <Link
                    href="/pilots"
                    className="inline-flex items-center text-gray-400 hover:text-white text-sm font-medium transition-colors"
                >
                    <ArrowLeft size={16} className="mr-2" /> Back to dashboard
                </Link>
            </div>
        </RidesShell>
    );
}

function PilotHistoryRow({ ride }: { ride: any }) {
    const completedAt =
        typeof ride.completedAt === "number"
            ? new Date(ride.completedAt)
            : (ride.completedAt?.toDate?.() ?? new Date());
    const rawPhone = ride.phone;
    const phone = rawPhone
        ? String(rawPhone).includes("*")
            ? String(rawPhone)
            : maskPhone(String(rawPhone))
        : null;
    return (
        <div className="bg-black/30 border border-white/5 rounded-xl p-4 opacity-90">
            <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-white">
                    {ride.pickupName} → {ride.dropName}
                    {ride.fare !== null && (
                        <span className="text-orange-400"> · {formatFare(ride.fare)}</span>
                    )}
                </p>
                <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border text-green-300 bg-green-500/15 border-green-500/20 shrink-0">
                    Completed
                </span>
            </div>
            <p className="text-sm text-gray-400 mt-1">
                {ride.guestName} · {formatRideTime(completedAt)}
            </p>
            {phone && (
                <p className="text-xs text-gray-500 mt-1">
                    <Phone size={12} className="inline mr-1" />
                    {phone}
                </p>
            )}
        </div>
    );
}
