"use strict";

import { describe, it, expect } from "vite-plus/test";
import { fallbackLaundryItems, restoreLaundryItems } from "../../../../app/laundry/draft";

const draft = (overrides: Record<string, unknown> = {}) => ({
    id: 1,
    name: "Shirt",
    quantity: 2,
    categoryId: "wash",
    steamIron: true,
    ...overrides,
});

describe("restoreLaundryItems", () => {
    const expectFallback = (restored: ReturnType<typeof restoreLaundryItems>) => {
        expect(restored).toHaveLength(1);
        expect(restored[0]).toMatchObject({
            name: "",
            quantity: 1,
            categoryId: "",
            steamIron: false,
        });
    };

    it("returns the fallback for a missing, non-array or empty draft", () => {
        expectFallback(restoreLaundryItems(null));
        expectFallback(restoreLaundryItems({ items: [] }));
        expectFallback(restoreLaundryItems([]));
        expect(fallbackLaundryItems()).toHaveLength(1);
    });

    it("passes a current draft through unchanged", () => {
        const saved = [draft()];
        expect(restoreLaundryItems(saved)).toEqual(saved);
    });

    it("turns legacy string quantities into numbers", () => {
        const restored = restoreLaundryItems([draft({ quantity: "3" })]);
        expect(restored[0].quantity).toBe(3);
    });

    it("clamps empty, invalid and below-one quantities to 1", () => {
        const restored = restoreLaundryItems([
            draft({ id: 1, quantity: "" }),
            draft({ id: 2, quantity: "abc" }),
            draft({ id: 3, quantity: 0 }),
            draft({ id: 4, quantity: -2 }),
            draft({ id: 5, quantity: undefined }),
        ]);
        expect(restored.map((i) => i.quantity)).toEqual([1, 1, 1, 1, 1]);
    });

    it("keeps whole quantities and drops any fraction", () => {
        expect(restoreLaundryItems([draft({ quantity: "2.7" })])[0].quantity).toBe(2);
    });

    it("fills in fields a legacy draft may be missing", () => {
        const restored = restoreLaundryItems([{ id: 7, name: "Towel", quantity: "4" }]);
        expect(restored).toEqual([
            { id: 7, name: "Towel", quantity: 4, categoryId: "", steamIron: false },
        ]);
    });

    it("skips entries that are not objects and keeps the order of the rest", () => {
        const restored = restoreLaundryItems([
            null,
            "Shirt",
            draft({ id: 2, name: "Jeans" }),
            draft({ id: 3, name: "Socks" }),
        ]);
        expect(restored.map((i) => i.name)).toEqual(["Jeans", "Socks"]);
    });

    it("keeps blank lines, defaulting a missing name to an empty string", () => {
        const restored = restoreLaundryItems([draft({ name: "   " }), { id: 2, quantity: "1" }]);
        expect(restored.map((i) => i.id)).toEqual([1, 2]);
        expect(restored.map((i) => i.name)).toEqual(["", ""]);
    });
});
