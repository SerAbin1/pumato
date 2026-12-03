import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { resolveAudienceTokens, type FcmTokenRecord } from "./notification-audience";

const auth = getAuth();
const db = getFirestore();
const messaging = getMessaging();

const MAX_TITLE = 120;
const MAX_BODY = 1000;

interface ManageNotificationsRequest {
    action?: "preview" | "send";
    title?: string;
    body?: string;
    targetUrl?: string;
    imageUrl?: string;
    roles?: unknown;
    campuses?: unknown;
}

async function verifyAdmin(token: string) {
    try {
        const decoded = await auth.verifyIdToken(token);
        return decoded.admin === true ? decoded : null;
    } catch {
        return null;
    }
}

function isInternalUrl(url: string): boolean {
    return url.startsWith("/");
}

function isHttpUrl(url: string): boolean {
    try {
        const u = new URL(url);
        return u.protocol === "http:" || u.protocol === "https:";
    } catch {
        return false;
    }
}

/** Enumerates every user whose custom `role` claim matches one of `roles`. */
async function listUidsByRoles(roles: string[]): Promise<Set<string>> {
    const uids = new Set<string>();
    let list = await auth.listUsers(1000);
    // eslint-disable-next-line no-constant-condition
    while (true) {
        for (const user of list.users) {
            const role = user.customClaims?.role as string | undefined;
            if (role && roles.includes(role)) uids.add(user.uid);
        }
        if (!list.pageToken) break;
        list = await auth.listUsers(1000, list.pageToken);
    }
    return uids;
}

export const manageNotifications = onCall<ManageNotificationsRequest>(async (request) => {
    const authHeader = request.rawRequest.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
        throw new HttpsError("unauthenticated", "Missing authorization header.");
    }

    const decoded = await verifyAdmin(authHeader.split(" ")[1]);
    if (!decoded) {
        throw new HttpsError("permission-denied", "Admin access required.");
    }

    const { action, title, body, targetUrl, imageUrl, roles, campuses } = request.data;

    if (action !== "preview" && action !== "send") {
        throw new HttpsError("invalid-argument", "Action must be 'preview' or 'send'.");
    }

    const cleanTitle = typeof title === "string" ? title.trim() : "";
    const cleanBody = typeof body === "string" ? body.trim() : "";
    if (!cleanTitle || cleanTitle.length > MAX_TITLE) {
        throw new HttpsError("invalid-argument", "Title is required (1-120 chars).");
    }
    if (!cleanBody || cleanBody.length > MAX_BODY) {
        throw new HttpsError("invalid-argument", "Message is required (1-1000 chars).");
    }
    if (targetUrl != null && targetUrl !== "" && !isInternalUrl(targetUrl)) {
        throw new HttpsError("invalid-argument", "Link must be an internal path starting with /.");
    }
    if (imageUrl != null && imageUrl !== "" && !isHttpUrl(imageUrl)) {
        throw new HttpsError("invalid-argument", "Image must be an http(s) URL.");
    }

    const roleList: string[] = Array.isArray(roles)
        ? roles.filter((r): r is string => typeof r === "string")
        : [];
    const campusList: string[] = Array.isArray(campuses)
        ? campuses.filter((c): c is string => typeof c === "string")
        : [];

    // 1. Gather every registered FCM token with its metadata.
    const tokenSnap = await db.collection("fcm_tokens").get();
    const tokens: FcmTokenRecord[] = [];
    for (const doc of tokenSnap.docs) {
        const data = doc.data();
        if (data?.token) {
            tokens.push({ uid: doc.id, token: data.token, campusId: data.campusId ?? null });
        }
    }

    // 2. Role filter -> set of uids whose claims match.
    let roleUidSet: Set<string>;
    if (roleList.length > 0) {
        roleUidSet = await listUidsByRoles(roleList);
    } else {
        roleUidSet = new Set();
    }

    // 3. Resolve the recipient tokens (role + campus intersection).
    const recipientTokens = resolveAudienceTokens(tokens, {
        roleUidSet,
        campuses: campusList,
    });

    if (action === "preview") {
        return { recipientCount: recipientTokens.length };
    }

    // 4. Send to every recipient and persist a history record.
    const notificationId = db.collection("notifications").doc().id;
    const now = new Date().toISOString();

    const dataPayload = {
        title: cleanTitle,
        body: cleanBody,
        targetUrl: targetUrl || "",
        imageUrl: imageUrl || "",
        tag: `custom-${notificationId}`,
        notificationId,
    };

    const messages = recipientTokens.map((t) =>
        messaging.send({
            token: t,
            data: dataPayload,
            webpush: {
                headers: { Urgency: "high", TTL: "86400" },
                notification: {
                    title: dataPayload.title,
                    body: dataPayload.body,
                    icon: "/android-chrome-192x192.png",
                    badge: "/favicon-32x32.png",
                    tag: dataPayload.tag,
                    renotify: true,
                    ...(dataPayload.imageUrl ? { image: dataPayload.imageUrl } : {}),
                    data: dataPayload,
                },
            },
        })
    );

    const results = await Promise.allSettled(messages);
    let sentCount = 0;
    let failedCount = 0;
    for (const result of results) {
        if (result.status === "fulfilled") sentCount++;
        else failedCount++;
    }

    const status = sentCount > 0 ? "sent" : "failed";

    await db
        .collection("notifications")
        .doc(notificationId)
        .set({
            id: notificationId,
            title: cleanTitle,
            body: cleanBody,
            targetUrl: targetUrl || "",
            imageUrl: imageUrl || "",
            roles: roleList,
            campuses: campusList,
            status,
            recipientCount: recipientTokens.length,
            sentCount,
            failedCount,
            createdAt: now,
            sentAt: now,
            createdBy: decoded.uid,
        });

    return {
        sent: sentCount,
        recipientCount: recipientTokens.length,
        failedCount,
        notificationId,
    };
});
