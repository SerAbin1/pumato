import { useState, useMemo } from "react";
import { serverTimestamp } from "firebase/firestore";
import { updateOrder } from "@/lib/repositories";
import DirectOrdersList from "./DirectOrdersList";
import OrdersBreakdown from "./OrdersBreakdown";
import { motion, AnimatePresence } from "framer-motion";
import {
    Check,
    X,
    Clock,
    MapPin,
    Phone,
    User,
    Loader2,
    AlertTriangle,
    BellOff,
    Timer,
} from "lucide-react";
import toast from "react-hot-toast";
import { sendFcmNotification } from "@/lib/functions";
import { formatTime } from "@/lib/dateUtils";
import { formatDeliverySlot } from "@/lib/preOrderSlots";
import { displayOrderNumber } from "@/lib/formatters";
import ConfirmModal from "@/app/components/ConfirmModal";
import type { User as FirebaseUser } from "firebase/auth";
import type { DateLike } from "@/lib/dateUtils";
import type { Order } from "@/lib/types";

const SUB_TABS = [
    { id: "inapp", label: "In-app" },
    { id: "breakdown", label: "Orders Breakdown" },
] as const;

const isPreOrder = (order: Order) => !!order.deliverySlot;

// Sorts by actual delivery time where we have one (campus-level slots carry a real
// date+start); legacy restaurant-level slots only carry a time-of-day label with no
// date, so they sort by that time-of-day, after every dated campus slot.
const preOrderSortKey = (order: Order) => {
    // Legacy orders stored plain strings or label-only restaurant slots.
    const slot = order.deliverySlot as
        | { source?: string; date?: string; start?: string; label?: string }
        | undefined;
    if (slot?.source === "campus" && slot.date && slot.start) {
        return `0_${slot.date}T${slot.start}`;
    }
    if (slot?.source === "restaurant" && slot.label) {
        const match = slot.label.match(/(\d+):(\d+)\s*(AM|PM)/i);
        if (match) {
            let h = parseInt(match[1], 10);
            const m = parseInt(match[2], 10);
            const ampm = match[3].toUpperCase();
            if (ampm === "PM" && h !== 12) h += 12;
            if (ampm === "AM" && h === 12) h = 0;
            return `1_${String(h * 60 + m).padStart(4, "0")}`;
        }
    }
    return "2_unknown";
};

const STATUS_INFO: Record<string, { label: string; color: string }> = {
    confirmed: { label: "Confirmed", color: "text-blue-400 bg-blue-500/10 border-blue-500/20" },
    viewed: {
        label: "Viewed by Partner",
        color: "text-green-400 bg-green-500/10 border-green-500/20",
    },
    ready_for_delivery: {
        label: "Ready for Delivery",
        color: "text-purple-400 bg-purple-500/10 border-purple-500/20",
    },
    out_of_stock: { label: "Out of Stock", color: "text-red-400 bg-red-500/10 border-red-500/20" },
    picked_up: {
        label: "Picked Up",
        color: "text-orange-400 bg-orange-500/10 border-orange-500/20",
    },
    delivered: { label: "Delivered", color: "text-gray-400 bg-gray-500/10 border-gray-500/20" },
};

function TimeAgo({ date }: { date: DateLike | null | undefined }) {
    if (!date) return null;
    return (
        <span className="text-xs text-gray-500 flex items-center gap-1">
            <Clock size={11} />
            {formatTime(date)}
        </span>
    );
}

function OrderCard({
    order,
    showActions = false,
    user,
    isDuplicate = false,
    duplicateLocation = null,
}: {
    order: Order;
    showActions?: boolean;
    user: FirebaseUser | null;
    isDuplicate?: boolean;
    duplicateLocation?: "same" | "in_progress" | null;
}) {
    const [processingId, setProcessingId] = useState<string | null>(null);
    const [showAckModal, setShowAckModal] = useState(false);
    const statusInfo = STATUS_INFO[order.status] || {
        label: order.status,
        color: "text-gray-400 bg-gray-500/10 border-gray-500/20",
    };
    const isOos = order.status === "out_of_stock";

    const handleAcknowledge = async () => {
        setProcessingId(order.id);
        try {
            await updateOrder(order.id, {
                status: "oos_acknowledged",
                oosAcknowledgedAt: serverTimestamp(),
            });
            toast.success("OOS order dismissed");
        } catch {
            toast.error("Failed to acknowledge order");
        } finally {
            setProcessingId(null);
        }
    };

    const handleAction = async (orderId: string, action: "confirm" | "cancel") => {
        setProcessingId(orderId);
        try {
            const newStatus = action === "confirm" ? "confirmed" : "cancelled";
            await updateOrder(orderId, {
                status: newStatus,
                adminProcessedAt: serverTimestamp(),
            });
            toast.success(`Order ${action === "confirm" ? "Confirmed" : "Cancelled"}`);

            if (action === "confirm" && user && order?.restaurantIds?.length > 0) {
                // The callable SDK sends the signed-in admin's ID token itself.
                sendFcmNotification({
                    role: "partner",
                    restaurantIds: order.restaurantIds,
                    orderId,
                }).catch((err) => console.warn("Partner FCM error:", err));
            }
        } catch {
            toast.error("Failed to update order");
        } finally {
            setProcessingId(null);
        }
    };

    return (
        <motion.div
            layout
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className={`border rounded-3xl overflow-hidden transition-all shadow-xl ${
                isDuplicate
                    ? "bg-yellow-950/20 border-yellow-500/50 shadow-yellow-900/10"
                    : isOos
                      ? "bg-red-950/20 border-red-500/30"
                      : "bg-white/5 border-white/10 hover:border-orange-500/30"
            }`}
        >
            {/* Duplicate phone warning banner */}
            {isDuplicate && (
                <div className="bg-yellow-500/10 px-5 py-2 flex items-center gap-2 border-b border-yellow-500/20">
                    <span className="text-[14px]">⚠️</span>
                    <span className="text-xs font-black text-yellow-400 uppercase tracking-widest">
                        {duplicateLocation === "in_progress"
                            ? "Duplicate already in Progress"
                            : "Potential duplicate order"}
                    </span>
                </div>
            )}

            {/* OOS banner */}
            {isOos && (
                <div className="bg-red-500/20 px-5 py-2 flex items-center justify-between gap-2 border-b border-red-500/20">
                    <div className="flex items-center gap-2">
                        <AlertTriangle size={14} className="text-red-400" />
                        <span className="text-xs font-black text-red-400 uppercase tracking-widest">
                            Out of Stock
                        </span>
                        {(order.outOfStockItems?.length ?? 0) > 0 && (
                            <span className="text-xs text-red-300/70">
                                — {order.outOfStockItems!.join(", ")}
                            </span>
                        )}
                    </div>
                    <button
                        onClick={() => setShowAckModal(true)}
                        disabled={processingId === order.id}
                        className="flex items-center gap-1.5 text-xs font-bold text-red-300 hover:text-white bg-red-500/20 hover:bg-red-600/50 px-3 py-1.5 rounded-lg border border-red-500/30 transition-all active:scale-95 disabled:opacity-50"
                    >
                        <BellOff size={12} />
                        Acknowledge
                    </button>
                </div>
            )}

            <ConfirmModal
                isOpen={showAckModal}
                onClose={() => setShowAckModal(false)}
                onConfirm={handleAcknowledge}
                title="Acknowledge OOS Order?"
                message={`This will dismiss the out-of-stock alert for order ${displayOrderNumber(order)}. It will be removed from the In Progress tab.`}
                confirmLabel="Yes, Dismiss"
                cancelLabel="Cancel"
                isDanger={false}
            />

            <div className="flex flex-col md:flex-row gap-0 justify-between">
                {/* Left: order details */}
                <div className="flex-1 p-6 space-y-4">
                    <div className="flex items-center gap-3">
                        <span className="text-xs font-black tracking-widest text-white">
                            {displayOrderNumber(order)}
                        </span>
                        <span
                            className={`text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border ${statusInfo.color}`}
                        >
                            {statusInfo.label}
                        </span>
                        {order.deliverySlot && (
                            <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border text-cyan-400 bg-cyan-500/10 border-cyan-500/20 flex items-center gap-1">
                                <Timer size={10} />
                                {formatDeliverySlot(order.deliverySlot)}
                            </span>
                        )}
                        <TimeAgo date={order.createdAt} />
                    </div>

                    {/* Items */}
                    <div className="space-y-2">
                        {order.items?.map((item, idx) => (
                            <div key={idx} className="flex items-start gap-3">
                                <span
                                    className={`font-bold w-6 h-6 flex items-center justify-center rounded text-sm shrink-0 ${
                                        isOos &&
                                        order.outOfStockItems?.includes(item.id || item.name)
                                            ? "bg-red-500/20 text-red-400 line-through"
                                            : "bg-white/10 text-white"
                                    }`}
                                >
                                    {item.quantity}
                                </span>
                                <div>
                                    <p
                                        className={`font-bold text-sm ${isOos && order.outOfStockItems?.includes(item.id || item.name) ? "text-red-400/60 line-through" : "text-white"}`}
                                    >
                                        {item.name}
                                    </p>
                                    <p className="text-[10px] text-gray-500">
                                        {item.restaurantName}
                                    </p>
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Instructions */}
                    {order.instructions && (
                        <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-xl px-3 py-2">
                            <p className="text-[10px] font-black text-yellow-400/70 uppercase tracking-widest mb-0.5">
                                Note
                            </p>
                            <p className="text-xs text-yellow-200">{order.instructions}</p>
                        </div>
                    )}

                    {/* Customer info */}
                    <div className="pt-3 border-t border-white/5 grid grid-cols-1 md:grid-cols-2 gap-2 text-sm">
                        {order.name && (
                            <div className="flex items-center gap-2 text-gray-300">
                                <User size={14} className="text-gray-500" />
                                <span className="font-bold">{order.name}</span>
                            </div>
                        )}
                        {order.phone && (
                            <div className="flex items-center gap-2 text-gray-300">
                                <Phone size={14} className="text-gray-500" />
                                <span>{order.phone}</span>
                            </div>
                        )}
                        <div className="flex items-start gap-2 text-gray-300 col-span-full">
                            <MapPin size={14} className="text-gray-500 mt-0.5 shrink-0" />
                            <span>
                                <span className="text-white font-bold">{order.campus}</span>
                                {order.address && (
                                    <span className="text-gray-400"> · {order.address}</span>
                                )}
                            </span>
                        </div>
                    </div>

                    {/* Horizontal Progress Timeline */}
                    <div className="pt-4 border-t border-white/5 mt-2">
                        <div className="flex items-start justify-between relative overflow-x-auto scrollbar-hide pb-2">
                            {/* Background track (drawn manually to connect dots) */}
                            <div className="absolute top-2.5 left-[8%] right-[8%] h-[2px] bg-white/5 z-0"></div>

                            {(
                                [
                                    { key: "createdAt", label: "Placed" },
                                    { key: "adminProcessedAt", label: "Confirmed" },
                                    { key: "partnerViewedAt", label: "Viewed" },
                                    { key: "readyAt", label: "Ready" },
                                    { key: "pickedUpAt", label: "Picked" },
                                    { key: "deliveredAt", label: "Delivered" },
                                ] as const
                            ).map((step, idx, arr) => {
                                // For Firestore timestamps or dates
                                const timeObj = order[step.key];
                                const isCompleted = !!timeObj;

                                // To color the connecting line up to the *last completed* step
                                const nextStepObj = arr[idx + 1] ? order[arr[idx + 1].key] : null;
                                const isLineActive = !!nextStepObj;

                                return (
                                    <div
                                        key={step.key}
                                        className="relative z-10 flex flex-col items-center gap-1.5 w-[16%] min-w-[60px]"
                                    >
                                        {/* Active Line Segment */}
                                        {idx < arr.length - 1 && isLineActive && (
                                            <div className="absolute top-2.5 left-1/2 w-full h-[2px] bg-orange-500/50 z-[-1]"></div>
                                        )}

                                        <div
                                            className={`w-5 h-5 rounded-full flex items-center justify-center text-[9px] border transition-colors ${isCompleted ? "bg-orange-500/20 border-orange-500/50 text-orange-400" : "bg-zinc-900 border-white/10 text-gray-600"}`}
                                        >
                                            {isCompleted ? (
                                                <Check size={10} />
                                            ) : (
                                                <div className="w-1.5 h-1.5 rounded-full bg-gray-700"></div>
                                            )}
                                        </div>
                                        <div className="flex flex-col items-center">
                                            <span
                                                className={`text-[9px] font-bold uppercase tracking-widest text-center ${isCompleted ? "text-orange-400/90" : "text-gray-500"}`}
                                            >
                                                {step.label}
                                            </span>
                                            {isCompleted && (
                                                <span className="text-[10px] text-gray-400/80 font-medium whitespace-nowrap mt-0.5 font-mono">
                                                    {formatTime(timeObj)}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>

                {/* Right: amount + actions (only for pending) */}
                {showActions && (
                    <div className="flex flex-col justify-between items-end gap-5 border-t md:border-t-0 md:border-l border-white/5 p-6 md:min-w-[190px]">
                        <div className="text-right">
                            <p className="text-xs text-gray-400 mb-1">Total</p>
                            <p className="text-3xl font-black text-white">
                                ₹{order.finalTotal || order.total || "0"}
                            </p>
                        </div>
                        <div className="flex flex-col gap-3 w-full">
                            <button
                                onClick={() => handleAction(order.id, "confirm")}
                                disabled={processingId === order.id}
                                className="w-full bg-green-600 hover:bg-green-500 text-white font-bold py-3 rounded-xl flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50"
                            >
                                {processingId === order.id ? (
                                    <Loader2 size={16} className="animate-spin" />
                                ) : (
                                    <Check size={16} />
                                )}
                                Confirm Order
                            </button>
                            <button
                                onClick={() => handleAction(order.id, "cancel")}
                                disabled={processingId === order.id}
                                className="w-full bg-white/5 hover:bg-red-500/20 text-gray-400 hover:text-red-400 font-bold py-2.5 rounded-xl flex items-center justify-center gap-2 transition-all border border-white/10 hover:border-red-500/30 disabled:opacity-50"
                            >
                                <X size={16} /> Cancel
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </motion.div>
    );
}

function HistoryOrderCard({ order }: { order: Order }) {
    const [expanded, setExpanded] = useState(false);
    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden">
            <button
                onClick={() => setExpanded((v) => !v)}
                className="w-full text-left p-4 flex items-center justify-between gap-4"
            >
                <div>
                    <span className="text-xs font-black tracking-widest text-white">
                        {displayOrderNumber(order)}
                    </span>
                    <span className="ml-3 text-xs text-gray-400">{order.name}</span>
                </div>
                <div className="text-right">
                    <p className="text-lg font-black text-white">
                        ₹{order.finalTotal || order.total}
                    </p>
                    <p className="text-[10px] text-gray-500">
                        {expanded ? "Hide" : "Show"} details
                    </p>
                </div>
            </button>
            {expanded && (
                <div className="border-t border-white/5 p-4 space-y-2 text-sm text-gray-300">
                    <div className="flex justify-between">
                        <span>Subtotal</span>
                        <span>₹{order.total}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>Delivery charge</span>
                        <span>₹{order.deliveryCharge}</span>
                    </div>
                    {order.discount ? (
                        <div className="flex justify-between">
                            <span>Discount</span>
                            <span>-₹{order.discount}</span>
                        </div>
                    ) : null}
                    {order.couponCode ? (
                        <div className="flex justify-between">
                            <span>Coupon</span>
                            <span>{order.couponCode}</span>
                        </div>
                    ) : null}
                    <div className="flex justify-between font-bold text-white border-t border-white/5 pt-2">
                        <span>Total</span>
                        <span>₹{order.finalTotal}</span>
                    </div>
                    <div className="pt-2 text-xs text-gray-400">
                        {order.campus}
                        {order.address ? ` · ${order.address}` : ""}
                    </div>
                    {order.items?.map((item, idx) => (
                        <div key={idx} className="flex justify-between text-xs">
                            <span>
                                {item.quantity}x {item.name}
                            </span>
                            <span>₹{item.price}</span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function EmptyState({ message }: { message: string }) {
    return (
        <div className="bg-white/5 border border-white/10 rounded-3xl p-16 text-center">
            <div className="w-16 h-16 bg-white/5 rounded-full flex items-center justify-center mx-auto mb-5 text-gray-600">
                <Check size={32} />
            </div>
            <h3 className="text-xl font-bold text-white mb-2">All clear!</h3>
            <p className="text-gray-500 text-sm">{message}</p>
        </div>
    );
}

export default function OrdersTab({
    orders,
    inProgressOrders = [],
    pastOrders = [],
    directOrders = [],
    loading,
    user,
}: {
    orders: Order[];
    inProgressOrders?: Order[];
    pastOrders?: Order[];
    /** In-app orders, which move through their own statuses and actions. */
    directOrders?: Order[];
    loading: boolean;
    user: FirebaseUser | null;
}) {
    const [subTab, setSubTab] = useState("inapp");

    // Pre-orders (any order carrying a deliverySlot, campus- or restaurant-level) live
    // only in their own tab — pulled out of Pending/In Progress/Past entirely so those
    // queues only ever show orders that need attention right now.
    const liveOrders = useMemo(() => orders.filter((o) => !isPreOrder(o)), [orders]);
    const liveInProgressOrders = useMemo(
        () => inProgressOrders.filter((o) => !isPreOrder(o)),
        [inProgressOrders]
    );
    const livePastOrders = useMemo(() => pastOrders.filter((o) => !isPreOrder(o)), [pastOrders]);

    const preOrders = useMemo(() => {
        const all = [...orders, ...inProgressOrders, ...pastOrders].filter(isPreOrder);
        return all.sort((a, b) => preOrderSortKey(a).localeCompare(preOrderSortKey(b)));
    }, [orders, inProgressOrders, pastOrders]);

    // OOS orders float to top within the in-progress list
    const sortedInProgress = [...liveInProgressOrders].sort((a, b) => {
        if (a.status === "out_of_stock" && b.status !== "out_of_stock") return -1;
        if (b.status === "out_of_stock" && a.status !== "out_of_stock") return 1;
        return 0;
    });

    // Calculate duplicate phones across ALL active (non-pre-order) orders
    const duplicatePhones = useMemo(() => {
        const phoneCounts: Record<string, number> = {};
        const duplicated = new Set<string>();
        const activeOrders = [...liveOrders, ...liveInProgressOrders];

        activeOrders.forEach((o) => {
            if (!o.phone) return;
            if (phoneCounts[o.phone]) {
                duplicated.add(o.phone);
            } else {
                phoneCounts[o.phone] = 1;
            }
        });
        return duplicated;
    }, [liveOrders, liveInProgressOrders]);

    // Group duplicate pending orders side-by-side while preserving original time order
    // Passes through Firestore's createdAt order, but reorders duplicates to sit directly below their first occurrence
    const sortedPending = useMemo(() => {
        const result: Order[] = [];
        const seen = new Set<string>();

        liveOrders.forEach((order) => {
            if (seen.has(order.phone)) {
                const firstIdx = result.findIndex((o) => o.phone === order.phone);
                result.splice(firstIdx + 1, 0, order);
            } else {
                seen.add(order.phone);
                result.push(order);
            }
        });

        return result;
    }, [liveOrders]);

    // Calculate duplicate location for each order: "same" = duplicate in pending (both in pending), "in_progress" = duplicate in in-progress tab
    const duplicateLocationMap = useMemo(() => {
        const map: Record<string, "same" | "in_progress"> = {};
        const inProgressPhones = new Set(liveInProgressOrders.map((o) => o.phone).filter(Boolean));

        liveOrders.forEach((order) => {
            const phone = order.phone;
            if (!phone) return;
            if (duplicatePhones.has(phone)) {
                // If phone also appears in in-progress, show cross-tab message
                map[phone] = inProgressPhones.has(phone) ? "in_progress" : "same";
            }
        });

        return map;
    }, [liveOrders, liveInProgressOrders, duplicatePhones]);

    const todayStr = new Date().toDateString();
    const isToday = (o: Order) => {
        const c =
            (o.createdAt as { toDate?: () => Date } | undefined)?.toDate?.() ??
            (o.createdAt instanceof Date ? o.createdAt : null);
        return !!c && c.toDateString() === todayStr;
    };
    const tabCounts = {
        inapp: directOrders.filter(isToday).length + preOrders.filter(isToday).length,
        breakdown: [...orders, ...inProgressOrders, ...pastOrders, ...directOrders].filter(
            (o) => isToday(o) && o.status === "delivered"
        ).length,
    };

    if (loading) {
        return (
            <div className="flex justify-center items-center h-64 text-gray-500">
                <Loader2 className="animate-spin mr-2" /> Loading orders...
            </div>
        );
    }

    return (
        <div className="max-w-5xl mx-auto">
            {/* Sub-tabs */}
            <div className="flex gap-1 mb-8 border-b border-white/10">
                {SUB_TABS.map((tab) => (
                    <button
                        key={tab.id}
                        data-testid={`${tab.id}-tab`}
                        onClick={() => setSubTab(tab.id)}
                        className={`px-5 py-3 text-sm font-bold transition-all border-b-2 flex items-center gap-2 ${
                            subTab === tab.id
                                ? "text-white border-orange-500"
                                : "text-gray-500 border-transparent hover:text-gray-300"
                        }`}
                    >
                        {tab.label}
                        {tabCounts[tab.id] > 0 && (
                            <span
                                className={`text-[10px] font-black px-1.5 py-0.5 rounded-full ${
                                    tab.id === "inapp"
                                        ? "bg-orange-500/20 text-orange-300"
                                        : "bg-gray-500/20 text-gray-400"
                                }`}
                            >
                                {tabCounts[tab.id]}
                            </span>
                        )}
                    </button>
                ))}
            </div>

            {/* Pending sub-tab */}
            {subTab === "pending" && (
                <div className="grid gap-6">
                    <AnimatePresence>
                        {sortedPending.length === 0 ? (
                            <EmptyState message="No pending orders to confirm right now." />
                        ) : (
                            sortedPending.map((order) => (
                                <OrderCard
                                    key={order.id}
                                    order={order}
                                    showActions
                                    user={user}
                                    isDuplicate={duplicatePhones.has(order.phone)}
                                    duplicateLocation={duplicateLocationMap[order.phone]}
                                />
                            ))
                        )}
                    </AnimatePresence>
                </div>
            )}

            {/* In-progress sub-tab */}
            {subTab === "inprogress" && (
                <div className="grid gap-6">
                    <AnimatePresence>
                        {sortedInProgress.length === 0 ? (
                            <EmptyState message="No orders currently being prepared." />
                        ) : (
                            sortedInProgress.map((order) => (
                                <OrderCard
                                    key={order.id}
                                    order={order}
                                    user={user}
                                    isDuplicate={duplicatePhones.has(order.phone)}
                                />
                            ))
                        )}
                    </AnimatePresence>
                </div>
            )}

            {/* Past sub-tab */}
            {subTab === "past" && (
                <div className="grid gap-6">
                    <AnimatePresence>
                        {livePastOrders.length === 0 ? (
                            <EmptyState message="No completed orders today yet." />
                        ) : (
                            livePastOrders.map((order) => (
                                <OrderCard key={order.id} order={order} user={user} />
                            ))
                        )}
                    </AnimatePresence>
                </div>
            )}

            {subTab === "inapp" && <DirectOrdersList orders={[...directOrders, ...preOrders]} />}

            {subTab === "breakdown" && (
                <OrdersBreakdown
                    orders={[...orders, ...inProgressOrders, ...pastOrders, ...directOrders]}
                />
            )}

            {/* History sub-tab — today's completed orders, expandable */}
            {subTab === "history" && (
                <div className="grid gap-4">
                    {livePastOrders.length === 0 ? (
                        <EmptyState message="No completed orders today yet." />
                    ) : (
                        livePastOrders.map((order) => (
                            <HistoryOrderCard key={order.id} order={order} />
                        ))
                    )}
                </div>
            )}

            {/* Pre-orders sub-tab — flat list across all statuses, soonest slot first */}
            {subTab === "preorders" && (
                <div className="grid gap-6">
                    <AnimatePresence>
                        {preOrders.length === 0 ? (
                            <EmptyState message="No pre-orders scheduled right now." />
                        ) : (
                            preOrders.map((order) => (
                                <OrderCard
                                    key={order.id}
                                    order={order}
                                    showActions={order.status === "placed"}
                                    user={user}
                                />
                            ))
                        )}
                    </AnimatePresence>
                </div>
            )}
        </div>
    );
}
