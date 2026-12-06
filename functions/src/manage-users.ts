import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getAuth } from "firebase-admin/auth";
import type { UserRecord } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { grantRole, revokeRole } from "./claims";
import { riderTransition } from "./rider-status";

const auth = getAuth();
const db = getFirestore();

interface ManageUsersRequest {
    action?: string;
    email?: string;
    password?: string;
    restaurantId?: string;
    uid?: string;
}

interface ManagedUser {
    uid: string;
    email?: string;
    restaurantId?: string;
    lastSignInTime?: string;
}

async function verifyAdmin(token: string) {
    try {
        const decoded = await auth.verifyIdToken(token);
        return decoded.admin === true;
    } catch {
        return false;
    }
}

export const manageUsers = onCall<ManageUsersRequest>(async (request) => {
    const authHeader = request.rawRequest.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
        throw new HttpsError("unauthenticated", "Missing authorization header.");
    }

    const token = authHeader.split(" ")[1];
    const isAdmin = await verifyAdmin(token);
    if (!isAdmin) {
        throw new HttpsError("permission-denied", "Admin access required.");
    }

    const { action, email, password, restaurantId, uid } = request.data;

    if (action === "CREATE_PARTNER") {
        if (!email || !password || !restaurantId) {
            throw new HttpsError("invalid-argument", "Email, password and restaurant required.");
        }

        let userRecord: UserRecord;
        try {
            userRecord = await auth.getUserByEmail(email);
        } catch {
            userRecord = await auth.createUser({ email, password, emailVerified: true });
        }

        await auth.setCustomUserClaims(
            userRecord.uid,
            grantRole(userRecord.customClaims, { role: "partner", restaurantId })
        );
        return { success: true, uid: userRecord.uid };
    }

    if (action === "CREATE_DELIVERY_PARTNER") {
        if (!email || !password) {
            throw new HttpsError("invalid-argument", "Email and password required.");
        }

        let userRecord: UserRecord;
        try {
            userRecord = await auth.getUserByEmail(email);
        } catch {
            userRecord = await auth.createUser({ email, password, emailVerified: true });
        }

        await auth.setCustomUserClaims(
            userRecord.uid,
            grantRole(userRecord.customClaims, { role: "deliveryPartner" })
        );
        return { success: true, uid: userRecord.uid };
    }

    const transition = action ? riderTransition(action) : null;
    if (transition) {
        if (!uid) {
            throw new HttpsError("invalid-argument", "Missing rider uid.");
        }
        const { from, to } = transition;
        const riderRef = db.collection("riders").doc(uid);
        const rider = await riderRef.get();
        if (rider.get("status") !== from) {
            throw new HttpsError("failed-precondition", `Rider is not ${from}.`);
        }

        const user = await auth.getUser(uid);
        await auth.setCustomUserClaims(
            uid,
            to === "approved"
                ? grantRole(user.customClaims, { role: "rider" })
                : revokeRole(user.customClaims, "rider")
        );
        await riderRef.update({
            status: to,
            updatedAt: FieldValue.serverTimestamp(),
            // A revoked rider must stop getting ride requests straight away.
            ...(to === "revoked" && { online: false }),
        });
        return { success: true };
    }

    if (action === "DELETE_USER") {
        if (!uid) {
            throw new HttpsError("invalid-argument", "Missing uid for deletion.");
        }
        await auth.deleteUser(uid);
        return { success: true };
    }

    if (action === "DELETE_RIDER") {
        if (!uid) {
            throw new HttpsError("invalid-argument", "Missing rider uid for deletion.");
        }
        // Delete the rider document from Firestore
        await db.collection("riders").doc(uid).delete();
        // Revoke the rider role but preserve other roles (partner, deliveryPartner, etc.)
        const user = await auth.getUser(uid);
        await auth.setCustomUserClaims(uid, revokeRole(user.customClaims, "rider"));
        return { success: true };
    }

    if (action === "LIST_USERS") {
        const listResult = await auth.listUsers(1000);
        const partners: ManagedUser[] = [];
        const deliveryPartners: ManagedUser[] = [];

        for (const user of listResult.users) {
            const claims = user.customClaims || {};

            if (claims.partner === true) {
                partners.push({
                    uid: user.uid,
                    email: user.email,
                    restaurantId: claims.restaurantId,
                    lastSignInTime: user.metadata.lastSignInTime,
                });
            }

            if (claims.deliveryPartner === true) {
                deliveryPartners.push({
                    uid: user.uid,
                    email: user.email,
                    lastSignInTime: user.metadata.lastSignInTime,
                });
            }
        }

        return { partners, deliveryPartners };
    }

    throw new HttpsError("invalid-argument", `Unknown action: ${action}`);
});
