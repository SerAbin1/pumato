import { describe, it, expect } from "vite-plus/test";
import {
    NotificationDraftSchema,
    NOTIFICATION_ROLES,
    type NotificationDraft,
} from "../../../../lib/schemas/notifications";

describe("NotificationDraftSchema", () => {
    const base: Partial<NotificationDraft> = {
        title: "Campus update",
        body: "The dining hall is now open.",
        targetUrl: "/delivery",
        imageUrl: "",
        roles: ["customer"],
        campuses: ["PU"],
    };

    it("accepts a valid minimal draft", () => {
        expect(() => NotificationDraftSchema.parse({ title: "Hi", body: "There" })).not.toThrow();
    });

    it("rejects empty title", () => {
        expect(() => NotificationDraftSchema.parse({ ...base, title: "" })).toThrow();
    });

    it("rejects empty body", () => {
        expect(() => NotificationDraftSchema.parse({ ...base, body: "" })).toThrow();
    });

    it("trims title and body", () => {
        const parsed = NotificationDraftSchema.parse({
            ...base,
            title: "  Hi  ",
            body: "  There  ",
        });
        expect(parsed.title).toBe("Hi");
        expect(parsed.body).toBe("There");
    });

    it("rejects a title over the max length", () => {
        expect(() => NotificationDraftSchema.parse({ ...base, title: "a".repeat(121) })).toThrow();
    });

    it("rejects a body over the max length", () => {
        expect(() => NotificationDraftSchema.parse({ ...base, body: "a".repeat(1001) })).toThrow();
    });

    it("rejects an external targetUrl", () => {
        expect(() =>
            NotificationDraftSchema.parse({ ...base, targetUrl: "https://evil.com" })
        ).toThrow();
    });

    it("accepts an internal targetUrl", () => {
        expect(() =>
            NotificationDraftSchema.parse({ ...base, targetUrl: "/partner" })
        ).not.toThrow();
    });

    it("accepts an empty targetUrl", () => {
        expect(() => NotificationDraftSchema.parse({ ...base, targetUrl: "" })).not.toThrow();
    });

    it("accepts a valid imageUrl", () => {
        expect(() =>
            NotificationDraftSchema.parse({ ...base, imageUrl: "https://example.com/img.png" })
        ).not.toThrow();
    });

    it("defaults roles and campuses to empty arrays", () => {
        const parsed = NotificationDraftSchema.parse({ title: "Hi", body: "There" });
        expect(parsed.roles).toEqual([]);
        expect(parsed.campuses).toEqual([]);
    });

    it("exposes every role in NOTIFICATION_ROLES", () => {
        expect(NOTIFICATION_ROLES).toEqual([
            "customer",
            "partner",
            "rider",
            "deliveryPartner",
            "admin",
        ]);
    });
});
