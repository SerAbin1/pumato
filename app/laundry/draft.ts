import type { LaundryItemDraft } from "./types";

/** The single empty clothing line the form starts on. */
export function fallbackLaundryItems(): LaundryItemDraft[] {
    return [{ id: Date.now(), name: "", quantity: 1, categoryId: "", steamIron: false }];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null;

/**
 * A draft saved before quantities became +/- buttons stored them as text (`"3"`,
 * or `""` for an untouched field). Turn that back into the number the order
 * schema expects, clamped to at least one whole item.
 */
function restoreItem(raw: Record<string, unknown>, index: number): LaundryItemDraft {
    const quantity = Number(raw.quantity);
    const id = Number(raw.id);
    return {
        id: Number.isFinite(id) ? id : Date.now() + index,
        name: typeof raw.name === "string" ? raw.name.trim() : "",
        quantity: Number.isFinite(quantity) ? Math.max(1, Math.floor(quantity)) : 1,
        categoryId: typeof raw.categoryId === "string" ? raw.categoryId : "",
        steamIron: raw.steamIron === true,
    };
}

/** Reads the persisted `pumato_laundry_items` draft, in whatever shape it was saved. */
export function restoreLaundryItems(saved: unknown): LaundryItemDraft[] {
    if (!Array.isArray(saved)) return fallbackLaundryItems();
    const rows = saved.filter(isRecord);
    if (rows.length === 0) return fallbackLaundryItems();
    return rows.map(restoreItem);
}
