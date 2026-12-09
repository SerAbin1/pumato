"use client";

import { useState, useMemo } from "react";
import { getDownloadURL, ref } from "firebase/storage";
import { Ban, Check, ExternalLink, Loader2, MessageCircle, Phone, Timer, X } from "lucide-react";
import toast from "react-hot-toast";

import { storage, db } from "@/lib/firebase";
import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { displayOrderNumber } from "@/lib/formatters";
import { formatDeliverySlot } from "@/lib/preOrderSlots";
import { formatAdminOrderMessage } from "@/lib/whatsapp";
import {
    customerStatusLabel,
    filterOrdersByStatus,
    ORDER_STATUS_FILTERS,
} from "@/lib/orderHistory";
import { flowErrorMessage, sendOrderEvent } from "@/lib/directOrders";
import CustomSelect from "@/app/components/CustomSelect";
import ConfirmModal from "@/app/components/ConfirmModal";
import type { FlowEvent } from "@/functions/src/order-flow";
import type { LegStatus, Order } from "@/lib/types";

const LEG_LABELS: Record<LegStatus, string> = {
    pending: "Waiting to confirm",
    confirmed: "Confirmed",
    unavailable: "Items unavailable",
    dropped: "Removed",
    paid: "Preparing",
    ready: "Ready",
};

const FINISHED = ["picked_up", "delivered", "cancelled"];

/** Orders an admin should look at first: a payment for Pumato to verify. */
const needsAdmin = (o: Order) =>
    o.status === "payment_submitted" && o.paymentCollector?.type === "pumato";

const minutesSince = (value: unknown): number | null => {
    const date =
        value instanceof Date
            ? value
            : ((value as { toDate?: () => Date } | undefined)?.toDate?.() ?? null);
    return date ? Math.floor((Date.now() - date.getTime()) / 60000) : null;
};

function isSameDay(a: Date, b: Date) {
    return a.toDateString() === b.toDateString();
}

function toDate(v: unknown): Date | null {
    if (!v) return null;
    if (v instanceof Date) return v;
    if (typeof v === "number") return new Date(v);
    if (typeof v === "string") {
        const d = new Date(v);
        return isNaN(d.getTime()) ? null : d;
    }
    const t = (v as { toDate?: () => Date }).toDate?.();
    if (t) return t;
    const seconds =
        (v as { seconds?: number; _seconds?: number } | undefined)?.seconds ??
        (v as { _seconds?: number } | undefined)?._seconds;
    if (typeof seconds === "number") return new Date(seconds * 1000);
    return null;
}

export default function DirectOrdersList({ orders }: { orders: Order[] }) {
    const [statusFilter, setStatusFilter] = useState("all");
    const [date, setDate] = useState(() => {
        const d = new Date();
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const dd = String(d.getDate()).padStart(2, "0");
        return `${yyyy}-${mm}-${dd}`;
    });
    const [dateText, setDateText] = useState(() => {
        const d = new Date();
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        return `${dd}-${mm}-${yyyy}`;
    });

    const sorted = useMemo(() => {
        const day = new Date(date + "T00:00:00");
        const dateFiltered = orders.filter((o) => {
            const c = toDate(o.createdAt);
            return c ? isSameDay(c, day) : false;
        });
        const filtered = filterOrdersByStatus(dateFiltered, statusFilter);
        const toTime = (o: Order) =>
            (o.updatedAt as { toDate?: () => Date } | undefined)?.toDate?.()?.getTime?.() ??
            (o.updatedAt instanceof Date ? (o.updatedAt as Date).getTime() : 0) ??
            (o.createdAt as { toDate?: () => Date } | undefined)?.toDate?.()?.getTime?.() ??
            (o.createdAt instanceof Date ? (o.createdAt as Date).getTime() : 0) ??
            0;
        return [...filtered].sort((a, b) => {
            const admin = Number(needsAdmin(b)) - Number(needsAdmin(a));
            if (admin !== 0) return admin;
            return toTime(b) - toTime(a);
        });
    }, [orders, statusFilter, date]);

    const statusLabel = (value: string) =>
        ORDER_STATUS_FILTERS.find((f) => f.value === value)?.label ?? value;

    return (
        <div className="grid gap-6">
            <div className="flex items-center gap-3">
                <label className="text-sm text-gray-400">Date</label>
                <input
                    type="text"
                    placeholder="DD-MM-YYYY"
                    value={dateText}
                    onChange={(e) => {
                        setDateText(e.target.value);
                        const v = e.target.value;
                        const m = v.match(/^(\d{2})-(\d{2})-(\d{4})$/);
                        if (m) {
                            const [, dd, mm, yyyy] = m;
                            setDate(`${yyyy}-${mm}-${dd}`);
                        }
                    }}
                    className="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                />
            </div>
            <CustomSelect
                options={ORDER_STATUS_FILTERS}
                value={statusFilter}
                onChange={(v) => setStatusFilter(v)}
                placeholder="Filter by status"
                className="max-w-xs"
            />
            {sorted.length === 0 ? (
                <p className="text-center text-gray-500 text-sm py-16">
                    {statusFilter && statusFilter !== "all"
                        ? `No in-app orders with status "${statusLabel(statusFilter)}".`
                        : "No in-app orders for this day."}
                </p>
            ) : (
                sorted.map((order) => <DirectOrderAdminCard key={order.id} order={order} />)
            )}
        </div>
    );
}

function DirectOrderAdminCard({ order }: { order: Order }) {
    const [busy, setBusy] = useState(false);
    const [confirmCancel, setConfirmCancel] = useState(false);
    const [confirmConfirm, setConfirmConfirm] = useState(false);
    const [confirmDeliver, setConfirmDeliver] = useState(false);
    const [confirmReady, setConfirmReady] = useState(false);
    const [delivering, setDelivering] = useState(false);

    const markDelivered = async () => {
        setDelivering(true);
        try {
            await runTransaction(db, async (tx) => {
                const ref = doc(db, "orders", order.id);
                const snap = await tx.get(ref);
                if (!snap.exists()) throw new Error("Order not found");
                if (snap.data().status !== "picked_up") throw new Error("not_picked_up");
                tx.update(ref, { status: "delivered", deliveredAt: serverTimestamp() });
            });
            toast.success("Order marked as Delivered");
        } catch {
            toast.error("Failed to mark delivered");
        } finally {
            setDelivering(false);
            setConfirmDeliver(false);
        }
    };

    const legs = Object.entries(order.legs || {});
    const collector = order.paymentCollector;
    const collectorName =
        collector?.type === "restaurant"
            ? order.items.find((i) => i.restaurantId === collector.restaurantId)?.restaurantName
            : collector
              ? "Pumato"
              : null;
    const idle = minutesSince(order.updatedAt ?? order.createdAt);

    const act = async (event: FlowEvent, done: string) => {
        setBusy(true);
        try {
            await sendOrderEvent(order.id, event);
            toast.success(done);
        } catch (error) {
            toast.error(flowErrorMessage(error));
        } finally {
            setBusy(false);
        }
    };

    const openScreenshot = async () => {
        if (!order.payment?.screenshotPath) return;
        const tab = window.open("", "_blank");
        try {
            const url = await getDownloadURL(ref(storage, order.payment.screenshotPath));
            if (tab) tab.location.href = url;
            else window.location.href = url;
        } catch {
            tab?.close();
            toast.error("Couldn't load the screenshot.");
        }
    };

    return (
        <div
            className={`bg-white/5 border rounded-2xl overflow-hidden ${needsAdmin(order) ? "border-orange-500/40" : "border-white/10"}`}
        >
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-white/5 bg-black/20">
                <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-black tracking-widest text-white">
                        {displayOrderNumber(order)}
                    </span>
                    <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border text-orange-300 bg-orange-500/10 border-orange-500/20">
                        {customerStatusLabel(order.status)}
                    </span>
                    {order.deliverySlot && (
                        <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border text-cyan-400 bg-cyan-500/10 border-cyan-500/20">
                            PRE-ORDER
                        </span>
                    )}
                    {order.deliverySlot && (
                        <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border text-cyan-400 bg-cyan-500/10 border-cyan-500/20 flex items-center gap-1">
                            <Timer size={10} />
                            {formatDeliverySlot(order.deliverySlot)}
                        </span>
                    )}
                </div>
                {idle !== null && !FINISHED.includes(order.status) && (
                    <span
                        className={`text-xs ${idle >= 15 ? "text-red-400 font-bold" : "text-gray-500"}`}
                    >
                        Last change {idle} min ago
                    </span>
                )}
            </div>

            <div className="p-5 space-y-4">
                <div className="text-sm text-gray-300">
                    <p className="font-bold text-white">{order.name}</p>
                    <p className="flex items-center gap-1 text-gray-400">
                        <Phone size={12} />
                        <a href={`tel:${order.phone}`} className="hover:text-white">
                            {order.phone}
                        </a>
                        <span className="text-gray-600">
                            · {order.campus}
                            {order.address ? ` · ${order.address}` : ""}
                        </span>
                    </p>
                </div>

                {legs.map(([restaurantId, leg]) => (
                    <div key={restaurantId} className="bg-black/20 rounded-xl p-3">
                        <div className="flex items-center justify-between text-xs mb-2">
                            <span className="font-bold text-white">
                                {order.items.find((i) => i.restaurantId === restaurantId)
                                    ?.restaurantName || restaurantId}
                            </span>
                            <span className="text-gray-400">{LEG_LABELS[leg.status]}</span>
                        </div>
                        {order.items
                            .filter((i) => i.restaurantId === restaurantId)
                            .map((item, idx) => (
                                <p
                                    key={idx}
                                    className={`text-sm ${leg.outOfStockItems?.includes(item.id) ? "line-through text-red-400/60" : "text-gray-300"}`}
                                >
                                    {item.quantity}× {item.name}
                                    {item.variant?.name ? ` (${item.variant.name})` : ""}
                                </p>
                            ))}
                    </div>
                ))}

                <div className="flex items-center justify-between text-sm border-t border-white/5 pt-3">
                    <span className="text-gray-500">
                        {collectorName ? `Payment to ${collectorName}` : "Not yet payable"}
                    </span>
                    <span className="font-black text-white">₹{order.finalTotal}</span>
                </div>

                {order.payment && (
                    <div className="text-xs text-gray-400 space-y-1">
                        <p>
                            Payment {order.payment.status.replace("_", " ")} · UTR{" "}
                            <span className="font-mono text-white">
                                {order.payment.transactionId}
                            </span>
                        </p>
                        <button
                            onClick={openScreenshot}
                            className="font-bold text-orange-400 hover:text-orange-300 flex items-center gap-1"
                        >
                            <ExternalLink size={12} /> View screenshot
                        </button>
                    </div>
                )}

                <div className="flex flex-wrap gap-2">
                    {order.status === "payment_submitted" && (
                        <>
                            <button
                                disabled={busy}
                                onClick={() => act({ type: "verify_payment" }, "Payment verified")}
                                className="flex-1 bg-green-600 hover:bg-green-500 disabled:opacity-40 text-white font-bold py-2 rounded-xl text-sm flex items-center justify-center gap-2"
                            >
                                {busy ? (
                                    <Loader2 size={14} className="animate-spin" />
                                ) : (
                                    <Check size={14} />
                                )}
                                Payment received
                            </button>
                            <button
                                disabled={busy}
                                onClick={() =>
                                    act({ type: "reject_payment" }, "Customer asked to pay again")
                                }
                                className="flex-1 bg-white/5 hover:bg-white/10 disabled:opacity-40 text-gray-300 font-bold py-2 rounded-xl text-sm flex items-center justify-center gap-2 border border-white/10"
                            >
                                <X size={14} /> Not received
                            </button>
                        </>
                    )}
                    {order.status === "awaiting_restaurants" && (
                        <button
                            disabled={busy}
                            onClick={() => setConfirmConfirm(true)}
                            className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-bold py-2 rounded-xl text-sm flex items-center justify-center gap-2"
                        >
                            {busy ? (
                                <Loader2 size={14} className="animate-spin" />
                            ) : (
                                <Check size={14} />
                            )}
                            Confirm order
                        </button>
                    )}
                    {order.status === "paid" && (
                        <button
                            disabled={busy}
                            onClick={() => setConfirmReady(true)}
                            className="flex-1 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-bold py-2 rounded-xl text-sm flex items-center justify-center gap-2"
                        >
                            {busy ? (
                                <Loader2 size={14} className="animate-spin" />
                            ) : (
                                <Check size={14} />
                            )}
                            Mark ready
                        </button>
                    )}
                    <a
                        href={`https://wa.me/${(() => {
                            const d = order.phone.replace(/\D/g, "");
                            return d.length === 10 ? "91" + d : d;
                        })()}?text=${formatAdminOrderMessage(order)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="bg-green-600/10 hover:bg-green-600/20 border border-green-500/20 text-green-400 font-bold py-2 px-4 rounded-xl text-sm flex items-center justify-center gap-2"
                    >
                        <MessageCircle size={14} /> WhatsApp customer
                    </a>
                    {!FINISHED.includes(order.status) && (
                        <button
                            disabled={busy}
                            onClick={() => setConfirmCancel(true)}
                            className="bg-red-600/10 hover:bg-red-600/20 border border-red-500/20 text-red-400 font-bold py-2 px-4 rounded-xl text-sm flex items-center justify-center gap-2"
                        >
                            <Ban size={14} /> Cancel order
                        </button>
                    )}
                    {order.status === "picked_up" && (
                        <button
                            disabled={delivering}
                            onClick={() => setConfirmDeliver(true)}
                            className="flex-1 bg-green-600 hover:bg-green-500 disabled:opacity-40 text-white font-bold py-2 rounded-xl text-sm flex items-center justify-center gap-2"
                        >
                            {delivering ? (
                                <Loader2 size={14} className="animate-spin" />
                            ) : (
                                <Check size={14} />
                            )}
                            Mark delivered
                        </button>
                    )}
                </div>
            </div>

            <ConfirmModal
                isOpen={confirmConfirm}
                onClose={() => setConfirmConfirm(false)}
                onConfirm={() => {
                    setConfirmConfirm(false);
                    void act({ type: "confirm" }, "Order confirmed");
                }}
                title="Confirm this order as admin?"
                message="Confirming is normally done by each restaurant. This will mark all restaurants in the order as having confirmed. Are you sure?"
                confirmLabel="Confirm order"
                cancelLabel="Keep waiting"
            />
            <ConfirmModal
                isOpen={confirmCancel}
                onClose={() => setConfirmCancel(false)}
                onConfirm={() => {
                    setConfirmCancel(false);
                    void act({ type: "cancel" }, "Order cancelled");
                }}
                title="Cancel this order?"
                message={`${displayOrderNumber(order)} will be cancelled for the customer and every restaurant. ${order.payment?.status === "verified" ? "The payment was already verified, so refund the customer separately." : ""}`}
                confirmLabel="Cancel order"
                cancelLabel="Keep it"
                isDanger
            />
            <ConfirmModal
                isOpen={confirmReady}
                onClose={() => setConfirmReady(false)}
                onConfirm={() => {
                    setConfirmReady(false);
                    void act({ type: "mark_ready" }, "Marked ready for delivery");
                }}
                title="Mark order as ready?"
                message={`${displayOrderNumber(order)} will be marked ready for delivery.`}
                confirmLabel="Mark ready"
                cancelLabel="Cancel"
            />
            <ConfirmModal
                isOpen={confirmDeliver}
                onClose={() => setConfirmDeliver(false)}
                onConfirm={markDelivered}
                title="Mark order as delivered?"
                message={`${displayOrderNumber(order)} will be marked delivered.`}
                confirmLabel="Mark delivered"
                cancelLabel="Cancel"
            />
        </div>
    );
}
