import { z } from "zod";

export const NOTIFICATION_MAX_TITLE = 120;
export const NOTIFICATION_MAX_BODY = 1000;

/** Roles a notification audience can be filtered by. Multi-select; empty = everyone. */
export const NOTIFICATION_ROLES = [
    "customer",
    "partner",
    "rider",
    "deliveryPartner",
    "admin",
] as const;

export type NotificationRole = (typeof NOTIFICATION_ROLES)[number];

/** Composer draft held in the admin UI before sending. */
export const NotificationDraftSchema = z.object({
    title: z.string().trim().min(1, "Title is required").max(NOTIFICATION_MAX_TITLE),
    body: z.string().trim().min(1, "Message is required").max(NOTIFICATION_MAX_BODY),
    targetUrl: z
        .string()
        .optional()
        .default("")
        .refine(
            (url) => !url || url.startsWith("/"),
            "Link must be an internal path starting with /"
        ),
    imageUrl: z.string().optional().default(""),
    roles: z
        .array(z.enum(["customer", "partner", "rider", "deliveryPartner", "admin"]))
        .default([]),
    campuses: z.array(z.string()).default([]),
});

export type NotificationDraft = z.infer<typeof NotificationDraftSchema>;

/** Persisted notification document (send history). */
export const NotificationSchema = NotificationDraftSchema.extend({
    id: z.string(),
    status: z.enum(["pending", "sent", "failed"]),
    recipientCount: z.number().int().nonnegative(),
    sentCount: z.number().int().nonnegative(),
    failedCount: z.number().int().nonnegative(),
    createdAt: z.any(),
    sentAt: z.any().nullable(),
    createdBy: z.string(),
});

export type Notification = z.infer<typeof NotificationSchema>;
