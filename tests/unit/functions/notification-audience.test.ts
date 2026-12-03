import { describe, it, expect } from "vite-plus/test";
import { resolveAudienceTokens } from "../../../functions/src/notification-audience";

const token = (uid: string, campusId: string | null = null) => ({
    uid,
    token: `tok-${uid}`,
    campusId,
});

describe("resolveAudienceTokens", () => {
    it("returns all tokens when no filters are applied", () => {
        const tokens = [token("u1"), token("u2", "PU")];
        expect(resolveAudienceTokens(tokens, { roleUidSet: new Set(), campuses: [] })).toEqual([
            "tok-u1",
            "tok-u2",
        ]);
    });

    it("filters by role uid set", () => {
        const tokens = [token("u1"), token("u2"), token("u3")];
        const roleUidSet = new Set(["u1", "u3"]);
        expect(resolveAudienceTokens(tokens, { roleUidSet, campuses: [] })).toEqual([
            "tok-u1",
            "tok-u3",
        ]);
    });

    it("filters by campus", () => {
        const tokens = [token("u1", "PU"), token("u2", "PTU"), token("u3", null)];
        expect(resolveAudienceTokens(tokens, { roleUidSet: new Set(), campuses: ["PU"] })).toEqual([
            "tok-u1",
        ]);
    });

    it("intersects role and campus filters", () => {
        const tokens = [
            token("u1", "PU"), // in role + PU -> keep
            token("u2", "PTU"), // in role + PTU -> drop
            token("u3", "PU"), // not in role + PU -> drop
            token("u4", null), // not in role -> drop
        ];
        const roleUidSet = new Set(["u1", "u2"]);
        expect(resolveAudienceTokens(tokens, { roleUidSet, campuses: ["PU"] })).toEqual(["tok-u1"]);
    });

    it("returns empty when nothing matches", () => {
        const tokens = [token("u1", "PU")];
        expect(
            resolveAudienceTokens(tokens, { roleUidSet: new Set(["u9"]), campuses: ["PTU"] })
        ).toEqual([]);
    });

    it("treats missing campusId as not matching any campus filter", () => {
        const tokens = [token("u1", null), token("u2", "PU")];
        expect(resolveAudienceTokens(tokens, { roleUidSet: new Set(), campuses: ["PU"] })).toEqual([
            "tok-u2",
        ]);
    });
});
