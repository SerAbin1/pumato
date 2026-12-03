"use client";

import { useEffect, useState, useCallback } from "react";
import { getToken } from "firebase/messaging";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db, getFirebaseMessaging, VAPID_KEY } from "@/lib/firebase";
import { COLLECTIONS } from "@/lib/constants";
import type { AdminUser } from "@/app/context/AdminAuthContext";

/**
 * Requests notification permission, obtains an FCM token, and persists it to
 * Firestore under `fcm_tokens/{uid}` so the Edge Function can look it up.
 *
 * Only runs client-side (guarded by `getFirebaseMessaging`).
 *
 * @param user - Firebase Auth user object (must have a `.uid`)
 * @param campusId - the user's selected campus, if any (stored on the token doc
 *   so admin broadcasts can target a campus)
 */
export function useFcmToken(
    user: AdminUser | null | undefined,
    { campusId }: { campusId?: string | null } = {}
): {
    /** null until checked; "unsupported" when this browser can't receive web push */
    permission: NotificationPermission | "unsupported" | null;
    token: string | null;
    /** Asks again; some browsers (Safari, Firefox) only prompt from a tap */
    request: () => Promise<void>;
} {
    const [permission, setPermission] = useState<NotificationPermission | "unsupported" | null>(
        null
    );
    const [token, setToken] = useState<string | null>(null);

    const uid = user?.uid;
    const restaurantId = user?.restaurantId ?? null;

    const requestAndSaveToken = useCallback(async () => {
        if (!uid) return;

        // 1. Ensure the browser supports FCM
        const messaging = await getFirebaseMessaging();
        if (!messaging) {
            setPermission("unsupported");
            return;
        }

        // 2. Ask for permission (no-op if already granted/denied)
        const perm = await Notification.requestPermission();
        setPermission(perm);
        if (perm !== "granted") return;

        // 3. Get the FCM token
        let fcmToken: string;
        try {
            fcmToken = await getToken(messaging, { vapidKey: VAPID_KEY });
        } catch (err) {
            console.warn("FCM getToken failed:", err);
            return;
        }

        if (!fcmToken) return;
        setToken(fcmToken);

        // 4. Derive the user's roles from their ID-token claims so admin
        //    broadcasts can target by role. Users with no role claim are
        //    customers.
        let roles: string[] = [];
        try {
            if (user) {
                const claims = await user.getIdTokenResult();
                const roleClaims = ["admin", "partner", "rider", "deliveryPartner"] as const;
                const claimed = roleClaims.filter((r) => claims.claims[r] === true);
                roles = claimed.length > 0 ? claimed : ["customer"];
            }
        } catch (err) {
            console.warn("FCM role claims failed:", err);
        }

        // 5. Only write to Firestore if anything has changed
        try {
            const tokenRef = doc(db, COLLECTIONS.FCM_TOKENS, uid);
            const existing = await getDoc(tokenRef);
            const existingData = existing.data();

            const tokenChanged = !existing.exists() || existingData?.token !== fcmToken;
            const restaurantIdChanged = existingData?.restaurantId !== restaurantId;
            const campusChanged = existingData?.campusId !== (campusId ?? null);
            const rolesChanged = JSON.stringify(existingData?.roles) !== JSON.stringify(roles);

            if (tokenChanged || restaurantIdChanged || campusChanged || rolesChanged) {
                await setDoc(tokenRef, {
                    token: fcmToken,
                    updatedAt: new Date().toISOString(),
                    restaurantId,
                    campusId: campusId ?? null,
                    roles,
                });
            }
        } catch (err) {
            console.warn("FCM token save failed:", err);
        }
    }, [uid, restaurantId, campusId, user]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void requestAndSaveToken();
    }, [requestAndSaveToken]);

    return { permission, token, request: requestAndSaveToken };
}
