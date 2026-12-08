"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
    ArrowLeft,
    Loader2,
    MessageCircle,
    Package,
    RotateCcw,
    ShoppingBag,
    X,
} from "lucide-react";
import toast from "react-hot-toast";

import Navbar from "../components/Navbar";
import { useUserAuth } from "@/app/context/UserAuthContext";
import { useCart } from "@/app/context/CartContext";
import DirectOrderPanel from "./components/DirectOrderPanel";
import { fetchPayment, subscribeUserOrders } from "@/lib/repositories";
import type { fetchUserOrders } from "@/lib/repositories";
import { isDirectOrder, sendOrderEvent, flowErrorMessage } from "@/lib/directOrders";
import { displayOrderNumber } from "@/lib/formatters";
import { formatDeliverySlot } from "@/lib/preOrderSlots";
import { formatOrderHelpMessage } from "@/lib/whatsapp";
import {
    partitionOrders,
    getRecentlyOrderedItems,
    resolveReorderItems,
    customerStatusLabel,
    isActiveOrder,
    isPrePaymentOrder,
} from "@/lib/orderHistory";
import { useFcmToken } from "@/app/hooks/useFcmToken";
import useFirestore from "@/app/hooks/useFirestore";
import { COLLECTIONS } from "@/lib/constants";
import { plainCartLine } from "@/lib/restaurants/menuItem";
import type { User } from "firebase/auth";
import type { MenuItem, Payment, Restaurant } from "@/lib/types";
import type { RecentItem } from "@/lib/orderHistory";

type UserOrder = Awaited<ReturnType<typeof fetchUserOrders>>[number];
type ReorderItem = ReturnType<typeof resolveReorderItems<RecentItem, MenuItem>>[number];

const STATUS_STYLES: Record<string, string> = {
    placed: "text-blue-400 bg-blue-500/10 border-blue-500/20",
    confirmed: "text-blue-400 bg-blue-500/10 border-blue-500/20",
    viewed: "text-yellow-400 bg-yellow-500/10 border-yellow-500/20",
    ready_for_delivery: "text-cyan-400 bg-cyan-500/10 border-cyan-500/20",
    out_of_stock: "text-red-400 bg-red-500/10 border-red-500/20",
    oos_acknowledged: "text-red-400 bg-red-500/10 border-red-500/20",
    picked_up: "text-purple-400 bg-purple-500/10 border-purple-500/20",
    delivered: "text-green-400 bg-green-500/10 border-green-500/20",
    cancelled: "text-gray-400 bg-gray-500/10 border-gray-500/20",
    awaiting_restaurants: "text-blue-400 bg-blue-500/10 border-blue-500/20",
    awaiting_customer: "text-red-400 bg-red-500/10 border-red-500/20",
    awaiting_payment: "text-orange-400 bg-orange-500/10 border-orange-500/20",
    payment_submitted: "text-green-400 bg-green-500/10 border-green-500/20",
    paid: "text-yellow-400 bg-yellow-500/10 border-yellow-500/20",
};

const formatDate = (date: Date | null) =>
    date
        ? date.toLocaleDateString([], { day: "numeric", month: "short" }) +
          " · " +
          date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : "";

interface OrderCardProps {
    order: UserOrder;
    user: User | null;
    upiId: string;
    upiPayeeName: string;
    payment?: Payment;
    restaurants: Restaurant[];
    foodDeliveryNumber: string;
}

function OrderCard({
    order,
    user,
    upiId,
    upiPayeeName,
    payment,
    restaurants,
    foodDeliveryNumber,
}: OrderCardProps) {
    const style = STATUS_STYLES[order.status] || STATUS_STYLES.placed;
    const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);

    // A customer can cancel their own in-app order before payment is done; the
    // Cloud Function owns the state transition (customer may cancel pre-payment).
    const cancelOrder = async () => {
        if (!isDirectOrder(order)) return;
        setCancellingOrderId(order.id);
        try {
            await sendOrderEvent(order.id, { type: "cancel" });
            toast.success("Order cancelled.");
        } catch (err) {
            toast.error(flowErrorMessage(err));
        } finally {
            setCancellingOrderId(null);
        }
    };

    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-white/5 bg-black/20">
                <div className="flex items-center gap-3 min-w-0">
                    <span className="text-xs font-black tracking-widest text-white shrink-0">
                        {displayOrderNumber(order)}
                    </span>
                    <span
                        className={`text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border shrink-0 ${style}`}
                    >
                        {customerStatusLabel(order.status)}
                    </span>
                </div>
                <span className="text-xs text-gray-500 shrink-0">
                    {formatDate(order.createdAt)}
                </span>
            </div>

            <div className="p-5 space-y-3">
                {order.deliverySlot && (
                    <p className="text-xs text-cyan-400 font-bold">
                        Delivery: {formatDeliverySlot(order.deliverySlot)}
                    </p>
                )}

                <div className="space-y-1.5">
                    {order.items?.map((item, idx) => (
                        <div key={idx} className="flex items-start gap-3 text-sm">
                            <span className="font-bold text-gray-500 shrink-0">
                                {item.quantity}×
                            </span>
                            <div className="min-w-0">
                                <p className="text-gray-200">
                                    {item.name}
                                    {item.variant?.name && (
                                        <span className="text-gray-500">
                                            {" "}
                                            ({item.variant.name})
                                        </span>
                                    )}
                                </p>
                                <p className="text-[10px] text-gray-600">{item.restaurantName}</p>
                            </div>
                        </div>
                    ))}
                </div>

                <div className="pt-3 border-t border-white/5 flex items-center justify-between gap-3">
                    <span className="text-xs text-gray-500 min-w-0 truncate">
                        {order.campus}
                        {order.address ? ` · ${order.address}` : ""}
                    </span>
                    <div className="flex items-center gap-3 shrink-0">
                        <span className="font-black text-white">₹{order.finalTotal}</span>
                        <a
                            href={`https://wa.me/${foodDeliveryNumber.replace(/\D/g, "")}?text=${formatOrderHelpMessage(order)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1.5 text-xs font-bold bg-white/10 hover:bg-white/20 text-white px-3 py-1.5 rounded-lg transition-colors"
                        >
                            <MessageCircle size={14} />
                            Help
                        </a>
                    </div>
                </div>

                {isDirectOrder(order) && isPrePaymentOrder(order) && (
                    <button
                        onClick={() => void cancelOrder()}
                        disabled={cancellingOrderId === order.id}
                        className="w-full bg-red-600/10 hover:bg-red-600/20 disabled:opacity-40 text-red-400 hover:text-red-300 font-bold py-2.5 rounded-xl text-sm transition-all border border-red-500/20 flex items-center justify-center gap-2"
                    >
                        {cancellingOrderId === order.id ? (
                            <Loader2 size={14} className="animate-spin" />
                        ) : (
                            <X size={14} />
                        )}
                        {cancellingOrderId === order.id ? "Cancelling..." : "Cancel Order"}
                    </button>
                )}

                {order.status !== "cancelled" && order.status !== "delivered" && (
                    <DirectOrderPanel
                        order={order}
                        restaurants={restaurants}
                        pumatoUpiId={upiId}
                        pumatoPayeeName={upiPayeeName}
                        user={user}
                        existingPayment={payment}
                    />
                )}
            </div>
        </div>
    );
}

export default function OrdersPage() {
    const router = useRouter();
    const { user, loading: authLoading } = useUserAuth();
    const {
        addToCart,
        setIsCartOpen,
        upiId,
        upiPayeeName,
        foodDeliveryNumber,
        restaurants: allRestaurants,
    } = useCart();

    const [orders, setOrders] = useState<UserOrder[]>([]);
    const [payments, setPayments] = useState<Record<string, Payment>>({});
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [restaurants, setRestaurants] = useState<Restaurant[] | null>(null);
    const { getDocument } = useFirestore();

    // Live, so in-app orders move as restaurants confirm and payments are verified.
    const [attempt, setAttempt] = useState(0);
    const seenStatuses = useRef<Map<string, string> | null>(null);
    const load = useCallback(() => setAttempt((n) => n + 1), []);

    useEffect(() => {
        if (!user) return;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setLoading(true);
        return subscribeUserOrders(
            user.uid,
            (history) => {
                // Every change to an in-app order is announced in-app; the ones that
                // need the customer (out of stock, ready to pay) are also pushed.
                const previous = seenStatuses.current;
                if (previous) {
                    for (const order of history) {
                        const before = previous.get(order.id);
                        if (isDirectOrder(order) && before && before !== order.status) {
                            toast(
                                `${displayOrderNumber(order)}: ${customerStatusLabel(order.status)}`,
                                { icon: order.status === "awaiting_customer" ? "⚠️" : "🔔" }
                            );
                        }
                    }
                }
                seenStatuses.current = new Map(history.map((o) => [o.id, o.status]));
                setOrders(history);
                setFailed(false);
                setLoading(false);
            },
            (error) => {
                console.error("Failed to load order history:", error);
                setFailed(true);
                setLoading(false);
            }
        );
    }, [user, attempt]);

    // WhatsApp-flow payments are keyed by order id, so this is a direct get each —
    // no query, no index, and it doubles as the duplicate guard.
    const whatsappOrderIds = useMemo(
        () =>
            orders
                .filter((o) => !isDirectOrder(o))
                .map((o) => o.id)
                .join(","),
        [orders]
    );
    useEffect(() => {
        const ids = whatsappOrderIds ? whatsappOrderIds.split(",") : [];
        let cancelled = false;
        void Promise.all(ids.map((id) => fetchPayment(id).catch(() => null))).then((filed) => {
            if (cancelled) return;
            setPayments(
                Object.fromEntries(filed.filter((p) => p !== null).map((p) => [p.orderId, p]))
            );
        });
        return () => {
            cancelled = true;
        };
    }, [whatsappOrderIds]);

    // Signed-out visitors have no history to show — orders are readable only by
    // the account that placed them.
    useEffect(() => {
        if (!authLoading && !user) router.push("/login");
    }, [authLoading, user, router]);

    // Ask for notification permission only once there's an in-app order to hear
    // about, so the prompt arrives with a reason.
    const awaitingUpdates = orders.some((o) => isDirectOrder(o) && isActiveOrder(o));
    useFcmToken(user && awaitingUpdates ? user : null);

    const { active, past } = partitionOrders(orders);
    const recentItems = useMemo(() => getRecentlyOrderedItems(orders), [orders]);

    // Reorder must price and stock-check against the live menu, not the
    // snapshot stored on the order — fetch just the restaurants involved.
    useEffect(() => {
        const ids = [
            ...new Set(
                recentItems.map((i) => i.restaurantId).filter((id): id is string => Boolean(id))
            ),
        ];
        if (ids.length === 0) return;
        let cancelled = false;
        void Promise.all(
            ids.map((id) => getDocument<Restaurant>(COLLECTIONS.RESTAURANTS, id).catch(() => null))
        ).then((docs) => {
            if (!cancelled) setRestaurants(docs.filter((d) => d !== null));
        });
        return () => {
            cancelled = true;
        };
    }, [recentItems, getDocument]);

    const reorderItems = useMemo(
        () => (restaurants ? resolveReorderItems(recentItems, restaurants) : []),
        [recentItems, restaurants]
    );

    // Only offered for `available` items, which always have a live menu item.
    const reorder = (item: ReorderItem) => {
        addToCart(
            {
                ...plainCartLine(item.live!),
                restaurantId: item.restaurantId,
                restaurantName: item.restaurantName,
            },
            1
        );
        setIsCartOpen(true);
        toast.success(`${item.name} added to cart`);
    };

    if (authLoading || (loading && orders.length === 0)) {
        return (
            <div className="min-h-screen bg-black text-white">
                <Navbar />
                <div className="flex items-center justify-center pt-40">
                    <Loader2 size={40} className="animate-spin text-orange-500" />
                </div>
            </div>
        );
    }

    if (!user) return null;

    return (
        <div className="min-h-screen bg-black text-white pb-24">
            <Navbar />

            <div className="max-w-3xl mx-auto px-4 py-8 pt-24">
                <Link
                    href="/"
                    className="inline-flex items-center text-gray-400 hover:text-white text-sm font-medium transition-colors mb-4"
                >
                    <ArrowLeft size={16} className="mr-2" /> Back to Store
                </Link>

                <h1 className="text-4xl font-black tracking-tight mb-8">My Orders</h1>

                {failed && (
                    <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-5 mb-6">
                        <p className="text-sm text-red-300 mb-3">
                            Couldn&apos;t load your orders. Check your connection and try again.
                        </p>
                        <button
                            onClick={load}
                            className="text-xs font-bold text-white bg-white/10 hover:bg-white/20 px-4 py-2 rounded-xl transition-colors"
                        >
                            Retry
                        </button>
                    </div>
                )}

                {!failed && orders.length === 0 && (
                    <div className="text-center py-20">
                        <Package size={48} className="mx-auto text-gray-700 mb-4" />
                        <p className="text-gray-400 font-medium mb-6">
                            You haven&apos;t placed any orders yet.
                        </p>
                        <Link
                            href="/"
                            className="inline-flex items-center gap-2 bg-orange-600 hover:bg-orange-500 text-white font-bold px-6 py-3 rounded-xl transition-colors"
                        >
                            <ShoppingBag size={16} /> Browse restaurants
                        </Link>
                    </div>
                )}

                {reorderItems.length > 0 && (
                    <motion.section
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="mb-10"
                    >
                        <h2 className="text-sm font-black uppercase tracking-widest text-gray-500 mb-4">
                            Order again
                        </h2>
                        <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-hide">
                            {reorderItems.map((item) => (
                                <div
                                    key={`${item.restaurantId}:${item.id}`}
                                    className="bg-white/5 border border-white/10 rounded-2xl p-4 min-w-[200px] flex flex-col gap-2"
                                >
                                    <div className="min-w-0">
                                        <p className="font-bold text-sm text-white truncate">
                                            {item.name}
                                        </p>
                                        <p className="text-[10px] text-gray-500 truncate">
                                            {item.restaurantName}
                                        </p>
                                    </div>
                                    <div className="flex items-center justify-between mt-auto pt-2">
                                        <span
                                            className={`text-sm font-black ${item.available ? "text-white" : "text-gray-600 line-through"}`}
                                        >
                                            ₹{item.price}
                                        </span>
                                        {!item.available ? (
                                            <span className="text-xs font-bold text-gray-500 px-3 py-1.5">
                                                Unavailable
                                            </span>
                                        ) : item.needsChoice ? (
                                            <Link
                                                href={`/restaurant?id=${item.restaurantId}&highlight=${encodeURIComponent(String(item.name))}`}
                                                className="flex items-center gap-1.5 text-xs font-bold bg-white/10 hover:bg-white/20 text-white px-3 py-1.5 rounded-lg transition-colors"
                                            >
                                                Customize
                                            </Link>
                                        ) : (
                                            <button
                                                onClick={() => reorder(item)}
                                                className="flex items-center gap-1.5 text-xs font-bold bg-orange-600 hover:bg-orange-500 text-white px-3 py-1.5 rounded-lg transition-colors"
                                            >
                                                <RotateCcw size={12} /> Reorder
                                            </button>
                                        )}
                                    </div>
                                    {item.timesOrdered > 1 && (
                                        <p className="text-[10px] text-gray-600">
                                            Ordered {item.timesOrdered} times
                                        </p>
                                    )}
                                </div>
                            ))}
                        </div>
                    </motion.section>
                )}

                {active.length > 0 && (
                    <section className="mb-10">
                        <h2 className="text-sm font-black uppercase tracking-widest text-gray-500 mb-4">
                            In progress
                        </h2>
                        <div className="space-y-4">
                            {active.map((order) => (
                                <OrderCard
                                    key={order.id}
                                    order={order}
                                    user={user}
                                    upiId={upiId}
                                    upiPayeeName={upiPayeeName}
                                    payment={payments[order.id]}
                                    restaurants={allRestaurants}
                                    foodDeliveryNumber={foodDeliveryNumber}
                                />
                            ))}
                        </div>
                    </section>
                )}

                {past.length > 0 && (
                    <section>
                        <h2 className="text-sm font-black uppercase tracking-widest text-gray-500 mb-4">
                            Past orders
                        </h2>
                        <div className="space-y-4">
                            {past.map((order) => (
                                <OrderCard
                                    key={order.id}
                                    order={order}
                                    user={user}
                                    upiId={upiId}
                                    upiPayeeName={upiPayeeName}
                                    payment={payments[order.id]}
                                    restaurants={allRestaurants}
                                    foodDeliveryNumber={foodDeliveryNumber}
                                />
                            ))}
                        </div>
                    </section>
                )}
            </div>
        </div>
    );
}
