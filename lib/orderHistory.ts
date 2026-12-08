import type { LiveMenuItem, MenuSource } from "@/lib/favourites";

/**
 * Pure derivations over a customer's past orders.
 * Everything here takes already-fetched orders so it stays testable.
 */

/** Statuses that mean the order is done with, one way or another. */
const CLOSED_STATUSES = new Set<string | undefined>(["delivered", "cancelled"]);

/** The parts of an order document these helpers read. */
export interface OrderLike {
    status?: string;
    items?: OrderLineLike[];
    finalTotal?: number | string;
    createdAt?: unknown;
}

export interface OrderLineLike {
    id?: string;
    name?: string;
    price?: string | number;
    unitPrice?: number;
    restaurantId?: string;
    restaurantName?: string;
    category?: string;
    isVeg?: boolean | null;
    image?: string;
}

/** What reordering reads from a live menu item. */
export interface ReorderMenuItem extends LiveMenuItem {
    price?: string | number;
    variants?: unknown[];
    addons?: unknown[];
}

export interface RecentItem {
    id?: string;
    name?: string;
    price?: string | number;
    restaurantId?: string;
    restaurantName?: string;
    category?: string;
    isVeg?: boolean | null;
    image?: string;
    lastOrderedAt: unknown;
    timesOrdered: number;
}

/** Customer-facing wording. Internal states the customer shouldn't have to parse. */
export const CUSTOMER_STATUS_LABELS: Record<string, string> = {
    placed: "Placed",
    confirmed: "Confirmed",
    viewed: "Being prepared",
    ready_for_delivery: "Ready",
    out_of_stock: "Item unavailable",
    oos_acknowledged: "Item unavailable",
    picked_up: "On the way",
    delivered: "Delivered",
    cancelled: "Cancelled",
    // In-app orders
    awaiting_restaurants: "Waiting for restaurant",
    awaiting_customer: "Action needed",
    awaiting_payment: "Ready to pay",
    payment_submitted: "Verifying payment",
    paid: "Being prepared",
};

export const customerStatusLabel = (status: string | undefined): string =>
    CUSTOMER_STATUS_LABELS[status as string] || "Placed";

/**
 * Admin-facing status filter options for the Live Orders in-app list: "all" first,
 * then every status, each with a distinct label.
 */
export const ORDER_STATUS_FILTERS: { value: string; label: string }[] = [
    { value: "all", label: "All" },
    { value: "placed", label: "Placed" },
    { value: "awaiting_restaurants", label: "Waiting for restaurant" },
    { value: "awaiting_customer", label: "Action needed" },
    { value: "awaiting_payment", label: "Ready to pay" },
    { value: "payment_submitted", label: "Verifying payment" },
    { value: "paid", label: "Payment verified" },
    { value: "ready_for_delivery", label: "Ready for delivery" },
    { value: "picked_up", label: "Picked up" },
    { value: "delivered", label: "Delivered" },
    { value: "cancelled", label: "Cancelled" },
    { value: "confirmed", label: "Confirmed" },
    { value: "viewed", label: "Being prepared" },
    { value: "out_of_stock", label: "Out of stock" },
    { value: "oos_acknowledged", label: "Out of stock acknowledged" },
];

/** Keeps only the orders in the given status; `all` (or a blank value) keeps everything. */
export const filterOrdersByStatus = <O extends OrderLike>(
    orders: O[] = [],
    status?: string | null
): O[] => (!status || status === "all" ? orders : orders.filter((o) => o.status === status));

/** An order still moving through the pipeline, as opposed to history. */
export const isActiveOrder = (order: OrderLike | null | undefined): boolean =>
    !CLOSED_STATUSES.has(order?.status);

/**
 * Statuses that mean a customer shouldn't cancel their own order any more: it
 * went through the payment stage (submitted / verified / paid) or the delivery
 * pipeline took over (ready for delivery, picked up, delivered), or already ended.
 * Orders still in their pre-payment states (`placed`, `awaiting_restaurants`,
 * `awaiting_customer`, `awaiting_payment`, …) remain cancellable by the customer.
 */
const NOT_CANCELABLE_STATUSES = [
    "cancelled",
    "delivered",
    "picked_up",
    "payment_submitted",
    "paid",
    "ready_for_delivery",
];

/** Whether a customer may still cancel their own order: before payment is done. */
export const isPrePaymentOrder = (order: OrderLike | null | undefined): boolean => {
    const status = order?.status;
    if (!status) return false;
    return !NOT_CANCELABLE_STATUSES.includes(status);
};

/**
 * Splits history into the orders still in flight and the ones that are done.
 * @param orders - Newest first
 */
export function partitionOrders<O extends OrderLike>(orders: O[] = []): { active: O[]; past: O[] } {
    const active: O[] = [];
    const past: O[] = [];
    for (const order of orders) {
        (isActiveOrder(order) ? active : past).push(order);
    }
    return { active, past };
}

/**
 * Identity of a menu item across orders. Variants and addons deliberately do
 * not participate: someone who ordered a half plate still wants "reorder this
 * dish" to point at the dish.
 */
const itemKey = (item: OrderLineLike) => `${item.restaurantId || ""}:${item.id || item.name}`;

/**
 * Distinct items the customer has ordered before, most recently ordered first.
 *
 * Cancelled orders are excluded — a cancelled order isn't evidence of a
 * preference, and re-suggesting it is a bad experience when the reason it was
 * cancelled was that the item never arrived.
 *
 * @param orders - Orders newest first, each with `items`
 * @param options.limit - Cap on how many distinct items to return
 * @returns Items with `timesOrdered` and their originating order fields
 */
export function getRecentlyOrderedItems(
    orders: OrderLike[] = [],
    { limit = 12 }: { limit?: number } = {}
): RecentItem[] {
    const seen = new Map<string, RecentItem>();

    for (const order of orders) {
        if (order?.status === "cancelled") continue;

        for (const item of order.items || []) {
            if (!item?.id && !item?.name) continue;
            const key = itemKey(item);
            const existing = seen.get(key);

            if (existing) {
                // Orders arrive newest first, so the first sighting is the most
                // recent one — keep it and just count the repeat.
                existing.timesOrdered += 1;
                continue;
            }

            seen.set(key, {
                id: item.id,
                name: item.name,
                price: item.unitPrice ?? item.price,
                restaurantId: item.restaurantId,
                restaurantName: item.restaurantName,
                category: item.category,
                isVeg: item.isVeg,
                image: item.image,
                lastOrderedAt: order.createdAt ?? null,
                timesOrdered: 1,
            });
        }
    }

    return [...seen.values()].slice(0, limit);
}

/**
 * Total a customer has spent on the orders that actually completed.
 */
export const totalSpent = (orders: OrderLike[] = []): number =>
    orders
        .filter((o) => o?.status === "delivered")
        .reduce((sum, o) => sum + (Number(o.finalTotal) || 0), 0);

/**
 * Pairs each "order again" item with the live menu item behind it.
 *
 * A past order snapshots price at the time it was placed, so reordering from
 * the snapshot would charge a stale price and happily add an item that has
 * since been hidden, marked out of stock, or deleted. Price, weight and
 * availability always come from the restaurant document instead.
 *
 * @param items - From `getRecentlyOrderedItems`
 * @returns items with `live` (menu item or null), current `price`,
 *   `available`, and `needsChoice` (variants/addons must be picked on the menu)
 */
export function resolveReorderItems<
    I extends Pick<RecentItem, "id" | "name" | "price" | "restaurantId" | "restaurantName">,
    M extends ReorderMenuItem,
>(items: I[] = [], restaurants: MenuSource<M>[] = []) {
    const byId = new Map(restaurants.map((r) => [r.id, r]));

    return items.map((item) => {
        const restaurant = byId.get(item.restaurantId as string);
        const live =
            restaurant?.menu?.find((m) => (item.id ? m.id === item.id : m.name === item.name)) ||
            null;
        const outOfStock =
            live?.isVisible === false ||
            (restaurant?.outOfStockCategories || []).includes(live?.category as string);
        const needsChoice = Boolean(live?.variants?.length || live?.addons?.length);

        return {
            ...item,
            name: live?.name || item.name,
            restaurantName: restaurant?.name || item.restaurantName,
            price: live ? live.price : item.price,
            live,
            available: Boolean(live) && restaurant?.isVisible !== false && !outOfStock,
            needsChoice,
        };
    });
}
