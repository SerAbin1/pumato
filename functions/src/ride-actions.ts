import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import type { DocumentData } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { getFcmTokensByUids } from "./fcm-tokens";
import {
    canPilotComplete,
    inAudience,
    isPilotCancelReason,
    isUrgentCancellation,
    pushAudience,
    rideRequestBody,
} from "./ride-flow";
import type { PushAudience } from "./ride-flow";

const db = getFirestore();
const auth = getAuth();
const messaging = getMessaging();

const USER_URL = "/rides";
const ADMIN_URL = "/admin";

interface Push {
    title: string;
    body: string;
    tag: string;
    ttl: number;
    targetUrl?: string;
}

async function pushUids(uids: string[], { ttl, targetUrl = USER_URL, ...push }: Push) {
    const tokens = await getFcmTokensByUids(uids);
    await Promise.allSettled(
        tokens.map((token) =>
            messaging.send({
                token,
                data: { ...push, targetUrl },
                webpush: { headers: { Urgency: "high", TTL: String(ttl) } },
            })
        )
    );
}

async function pushRiders({ campusId, onlineOnly, gender }: PushAudience, push: Push) {
    let riders = db
        .collection("riders")
        .where("status", "==", "approved")
        .where("campusId", "==", campusId);
    if (onlineOnly) riders = riders.where("online", "==", true);
    const snap = await riders.get();
    await pushUids(
        snap.docs.filter((doc) => inAudience(doc.data(), gender)).map((doc) => doc.id),
        push
    );
}

const toDate = (value: unknown) => (value instanceof Timestamp ? value.toDate() : undefined);

const rideBrief = (data: DocumentData) => ({
    pickupName: data.pickupName as string,
    dropName: data.dropName as string,
    fare: data.fare as number | null,
    riderPreference: data.riderPreference ?? "any",
    campusId: data.campusId as string,
    passengers: data.passengers as number | undefined,
    scheduledFor: toDate(data.scheduledFor),
    scheduled: data.scheduledFor !== undefined,
});

/** Admins are identified by their custom claim, so the alert follows the account, not a hard-coded list. */
async function adminUids(): Promise<string[]> {
    const uids: string[] = [];
    let pageToken: string | undefined;
    do {
        const page = await auth.listUsers(1000, pageToken);
        for (const user of page.users) {
            const claims = user.customClaims as Record<string, unknown> | undefined;
            if (claims?.admin === true) uids.push(user.uid);
        }
        pageToken = page.pageToken;
    } while (pageToken);
    return uids;
}

/**
 * A pilot cancels a ride they accepted: it goes straight back to the pool,
 * the customer is told why, and admins log every cancellation. Within 30
 * minutes of pickup the admins also get an urgent alert.
 */
export const pilotCancelRide = onCall<{ requestId: string; reason: string }>(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Sign in to cancel a ride.");
    const { requestId, reason } = request.data;
    if (typeof requestId !== "string" || !requestId) {
        throw new HttpsError("invalid-argument", "Missing ride id.");
    }
    if (!isPilotCancelReason(reason)) {
        throw new HttpsError("invalid-argument", "Pick a cancellation reason.");
    }

    const uid = request.auth.uid;
    const rider = await db.collection("riders").doc(uid).get();
    if (rider.get("status") !== "approved") {
        throw new HttpsError("permission-denied", "Only approved pilots can cancel rides.");
    }

    const now = new Date();
    const ref = db.collection("ride_requests").doc(requestId);
    // One id for the log, even if the transaction has to retry.
    const logRef = db.collection("ride_cancellations").doc();
    const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const ride = snap.data();
        if (!ride || ride.status !== "accepted" || ride.riderUid !== uid) {
            throw new HttpsError("failed-precondition", "This ride isn't assigned to you.");
        }
        const scheduledFor = toDate(ride.scheduledFor);
        if (!scheduledFor) {
            throw new HttpsError(
                "failed-precondition",
                "Only scheduled rides can be released here."
            );
        }

        // Releasing every assignment field is what puts it back in the pool:
        // the transaction that grants a ride refuses anything but `pending`.
        tx.update(ref, {
            status: "pending",
            riderUid: FieldValue.delete(),
            riderName: FieldValue.delete(),
            riderPhone: FieldValue.delete(),
            riderPhoneMasked: FieldValue.delete(),
            riderRating: FieldValue.delete(),
            riderRatingCount: FieldValue.delete(),
            acceptedAt: FieldValue.delete(),
            userConfirmedAt: FieldValue.delete(),
            // The shared reason makes the ride trigger log it to admin Telegram
            // and free the pilot's ON RIDE lock, just like a ride-now cancel.
            pilotCancelReason: reason,
            pilotCancelledAt: Timestamp.fromDate(now),
        });
        const urgent = isUrgentCancellation(scheduledFor, now);
        tx.set(logRef, {
            requestId,
            riderUid: uid,
            riderName: rider.get("name") ?? ride.riderName ?? "",
            reason,
            urgent,
            cancelledAt: Timestamp.fromDate(now),
            scheduledFor: ride.scheduledFor,
            pickupName: ride.pickupName,
            dropName: ride.dropName,
            userId: ride.userId ?? null,
            campusId: ride.campusId,
        });
        return { ride, urgent };
    });

    const { ride, urgent } = result;
    const jobs: Promise<void>[] = [];
    // The shared ride trigger tells the customer and logs the reason to admin
    // Telegram. Here we only add the reachable pilot pool and urgent admin alert.
    // A scheduled request is visible to every approved pilot on its campus,
    // online or not, so the reopened request goes out the same way.
    jobs.push(
        pushRiders(pushAudience("new", rideBrief(ride)), {
            title: "Scheduled ride needs a pilot",
            body: rideRequestBody(rideBrief(ride)),
            tag: "ride-request",
            ttl: 30 * 60,
        })
    );
    if (urgent) {
        jobs.push(
            adminUids().then((uids) =>
                pushUids(uids, {
                    title: "URGENT: pilot cancelled a ride",
                    body: `${ride.riderName ?? "A pilot"} cancelled ${rideRequestBody(rideBrief(ride))} (${reason}). Less than 30 min to pickup.`,
                    tag: "ride-urgent-cancellation",
                    ttl: 60 * 60,
                    targetUrl: ADMIN_URL,
                })
            )
        );
    }
    await Promise.allSettled(jobs);
    return { ok: true, urgent };
});

/** Only the accepted pilot can complete a scheduled ride, and not before its pickup time. */
export const pilotCompleteRide = onCall<{ requestId: string }>(async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Sign in to complete a ride.");
    const { requestId } = request.data;
    if (typeof requestId !== "string" || !requestId) {
        throw new HttpsError("invalid-argument", "Missing ride id.");
    }

    const now = new Date();
    await db.runTransaction(async (tx) => {
        const ref = db.collection("ride_requests").doc(requestId);
        const snap = await tx.get(ref);
        const ride = snap.data();
        if (!ride || ride.status !== "accepted" || ride.riderUid !== request.auth?.uid) {
            throw new HttpsError("failed-precondition", "This ride isn't assigned to you.");
        }
        const scheduledFor = toDate(ride.scheduledFor);
        if (!scheduledFor || !canPilotComplete(scheduledFor, now)) {
            throw new HttpsError(
                "failed-precondition",
                "You can complete it from the pickup time."
            );
        }
        tx.update(ref, { status: "completed", completedAt: Timestamp.fromDate(now) });
    });
    return { ok: true };
});
