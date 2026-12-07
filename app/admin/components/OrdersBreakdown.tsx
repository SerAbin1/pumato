"use client";

import { useState, useMemo } from "react";
import { formatTime } from "@/lib/dateUtils";
import { displayOrderNumber } from "@/lib/formatters";
import type { Order } from "@/lib/types";

function isSameDay(a: Date, b: Date) {
    return a.toDateString() === b.toDateString();
}

function toDate(v: unknown): Date | null {
    if (!v) return null;
    if (v instanceof Date) return v;
    const t = (v as { toDate?: () => Date }).toDate?.();
    return t ?? null;
}

export default function OrdersBreakdown({ orders }: { orders: Order[] }) {
    const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
    const [dateText, setDateText] = useState(() => {
        const d = new Date();
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        return `${dd}-${mm}-${yyyy}`;
    });

    const dayOrders = useMemo(() => {
        const d = new Date(date);
        return orders.filter((o) => {
            const c = toDate(o.createdAt) ?? toDate(o.deliveredAt) ?? toDate(o.updatedAt);
            return c ? isSameDay(c, d) : false;
        });
    }, [orders, date]);

    const sorted = useMemo(
        () =>
            [...dayOrders].sort((a, b) => {
                const da = toDate(a.deliveredAt) ?? toDate(a.updatedAt) ?? toDate(a.createdAt);
                const db = toDate(b.deliveredAt) ?? toDate(b.updatedAt) ?? toDate(b.createdAt);
                return (db?.getTime() ?? 0) - (da?.getTime() ?? 0);
            }),
        [dayOrders]
    );

    const summary = useMemo(() => {
        let count = sorted.length;
        let total = 0;
        let restaurantPayout = 0;
        let delivery = 0;
        for (const o of sorted) {
            total += o.finalTotal || o.total || 0;
            restaurantPayout += (o.total || 0) - (o.deliveryCharge || 0);
            delivery += o.deliveryCharge || 0;
        }
        return { count, total, restaurantPayout, delivery };
    }, [sorted]);

    const [expanded, setExpanded] = useState<string | null>(null);

    return (
        <div className="space-y-6">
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

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
                    <p className="text-xs text-gray-400">Total orders</p>
                    <p className="text-2xl font-black text-white">{summary.count}</p>
                </div>
                <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
                    <p className="text-xs text-gray-400">Total amount</p>
                    <p className="text-2xl font-black text-white">₹{summary.total}</p>
                </div>
                <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
                    <p className="text-xs text-gray-400">Pay to restaurants</p>
                    <p className="text-2xl font-black text-white">₹{summary.restaurantPayout}</p>
                </div>
                <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
                    <p className="text-xs text-gray-400">Delivery charge</p>
                    <p className="text-2xl font-black text-white">₹{summary.delivery}</p>
                </div>
            </div>

            <div className="grid gap-3">
                {sorted.length === 0 ? (
                    <p className="text-center text-gray-500 text-sm py-16">
                        No orders for this day.
                    </p>
                ) : (
                    sorted.map((order) => (
                        <div
                            key={order.id}
                            className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden"
                        >
                            <button
                                onClick={() =>
                                    setExpanded((v) => (v === order.id ? null : order.id))
                                }
                                className="w-full text-left p-4 flex items-center justify-between gap-4"
                            >
                                <div>
                                    <span className="text-xs font-black tracking-widest text-white">
                                        {displayOrderNumber(order)}
                                    </span>
                                    <span className="ml-3 text-xs text-gray-400">{order.name}</span>
                                    <span className="ml-3 text-[10px] text-gray-500">
                                        {formatTime(
                                            toDate(order.deliveredAt) ?? toDate(order.createdAt)
                                        )}
                                    </span>
                                </div>
                                <div className="text-right">
                                    <p className="text-lg font-black text-white">
                                        ₹{order.finalTotal || order.total}
                                    </p>
                                    <p className="text-[10px] text-gray-500">
                                        {expanded === order.id ? "Hide" : "Show"} details
                                    </p>
                                </div>
                            </button>
                            {expanded === order.id && (
                                <div className="border-t border-white/5 p-4 space-y-2 text-sm text-gray-300">
                                    <pre className="text-xs text-gray-400 whitespace-pre-wrap break-all">
                                        {JSON.stringify(order, null, 2)}
                                    </pre>
                                </div>
                            )}
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}
