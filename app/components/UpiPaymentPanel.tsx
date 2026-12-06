"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, CheckCircle2, IndianRupee } from "lucide-react";
import toast from "react-hot-toast";
import { QRCodeSVG } from "qrcode.react";

import {
    buildUpiUri,
    isValidTransactionId,
    normalizeTransactionId,
    paymentReference,
} from "@/lib/upi";
import { createPayment } from "@/lib/repositories";
import { serverTimestamp } from "firebase/firestore";
import type { FirebaseError } from "firebase/app";
import type { Payment } from "@/lib/types";

interface UpiPaymentPanelProps {
    order: { id: string; orderNumber?: string; finalTotal: number | string };
    user: { uid: string } | null;
    upiId: string;
    upiPayeeName: string;
    existingPayment?: Payment | null;
}

/**
 * Pay-by-UPI for one order using a dynamic QR code.
 *
 * The QR encodes the UPI URI with amount, payee, and order reference.
 * User scans with any UPI app → amount pre-filled → pays → pastes transaction ID.
 */
export default function UpiPaymentPanel({
    order,
    user,
    upiId,
    upiPayeeName,
    existingPayment,
}: UpiPaymentPanelProps) {
    const [payment, setPayment] = useState<Payment | null>(existingPayment || null);
    const [transactionId, setTransactionId] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    const uri = buildUpiUri({
        vpa: upiId,
        payeeName: upiPayeeName,
        amount: Number(order.finalTotal),
        orderNumber: order.orderNumber,
    });

    if (!uri) return null;

    if (payment) {
        return (
            <div className="flex items-start gap-3 bg-green-500/10 border border-green-500/20 rounded-xl px-4 py-3">
                <CheckCircle2 size={18} className="text-green-400 shrink-0 mt-0.5" />
                <div>
                    <p className="text-sm font-bold text-green-300">
                        We&apos;ve received it, confirming shortly
                    </p>
                    <p className="text-[11px] text-green-400/70 mt-0.5">
                        Reference {payment.transactionId}
                    </p>
                </div>
            </div>
        );
    }

    const submit = async () => {
        const normalized = normalizeTransactionId(transactionId);
        if (!isValidTransactionId(normalized)) {
            toast.error("That doesn't look like a UPI transaction ID.");
            return;
        }

        setSubmitting(true);
        try {
            const record: Payment = {
                orderId: order.id,
                userId: user!.uid,
                orderNumber: order.orderNumber,
                amount: Number(order.finalTotal),
                reference: paymentReference(order.orderNumber),
                transactionId: normalized,
                status: "pending_verification",
                createdAt: serverTimestamp(),
            };
            await createPayment(record);
            setPayment(record);
        } catch (error) {
            console.error("Failed to record payment:", error);
            // A create-only rule means a second submission lands here rather
            // than overwriting the first.
            toast.error(
                (error as FirebaseError)?.code === "permission-denied"
                    ? "A payment is already recorded for this order."
                    : "Couldn't record that. Try again."
            );
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="bg-white/5 border border-white/10 rounded-xl p-4 space-y-4">
                <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-gray-300">Scan to Pay</p>
                    <p className="text-xs text-gray-500">₹{order.finalTotal}</p>
                </div>
                <div className="flex justify-center">
                    <div className="bg-white p-4 rounded-lg">
                        <QRCodeSVG
                            value={`upi://pay?${uri}`}
                            size={180}
                            level="M"
                            includeMargin={true}
                        />
                    </div>
                </div>
                <p className="text-[10px] text-gray-500 text-center">
                    Opens any UPI app (GPay, PhonePe, Paytm, etc.) with amount pre-filled
                </p>
                <div className="pt-2 border-t border-white/10">
                    <p className="text-xs font-bold text-gray-300 mb-2">
                        After paying, enter the transaction ID:
                    </p>
                    <input
                        id={`utr-${order.id}`}
                        ref={inputRef}
                        value={transactionId}
                        onChange={(e) => setTransactionId(e.target.value)}
                        placeholder="e.g. 412345678901"
                        inputMode="text"
                        autoComplete="off"
                        className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white placeholder:text-gray-600 focus:outline-none focus:border-orange-500/50"
                    />
                    <button
                        onClick={submit}
                        disabled={submitting || !transactionId.trim()}
                        className="w-full mt-3 flex items-center justify-center gap-2 bg-orange-600 hover:bg-orange-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-lg text-sm transition-colors"
                    >
                        {submitting ? (
                            <>
                                <Loader2 size={14} className="animate-spin" /> Submitting
                            </>
                        ) : (
                            "Submit Transaction ID"
                        )}
                    </button>
                    <p className="text-[10px] text-gray-600 leading-relaxed text-center mt-2">
                        Find it in your UPI app under the payment&apos;s details — it may be called
                        UTR, RRN, or transaction ID.
                    </p>
                </div>
            </div>
        </div>
    );
}
