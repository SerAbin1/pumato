/**
 * UPI deep links and transaction-reference handling.
 *
 * Paying over UPI is an *app switch*, not a page navigation: we hand the user
 * off to GPay/PhonePe/Paytm and the UPI intent spec has no way to redirect
 * back. Nothing here should try to build one — the return is always manual,
 * and confirmation comes from the reference the user pastes back.
 */

export interface UpiLinkParams {
    /** Payee UPI ID, from admin Global Settings */
    vpa?: string;
    /** Shown in the UPI app's confirm screen */
    payeeName?: string;
    /** Rupees */
    amount?: number | string | null;
    /** Becomes the merchant reference */
    orderNumber?: string;
    /** Transaction note */
    note?: string;
}

/** A VPA looks like `name@bank`. Deliberately loose — banks keep adding handles. */
const VPA_PATTERN = /^[\w.\-_]{2,256}@[a-zA-Z]{2,64}$/;

/**
 * NPCI reference numbers are 12 digits, but the apps disagree about what they
 * surface: GPay shows a 12-digit UPI transaction ID, PhonePe a longer
 * alphanumeric one. Accept a broad alphanumeric range rather than rejecting a
 * reference the user is reading off their own screen.
 */
const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9]{8,35}$/;

export const isValidVpa = (vpa: string | null | undefined): boolean =>
    VPA_PATTERN.test(String(vpa || "").trim());

/** @returns the reference normalised for storage, or "" if unusable */
export const normalizeTransactionId = (value: string | null | undefined): string =>
    String(value || "")
        .trim()
        .toUpperCase();

export const isValidTransactionId = (value: string | null | undefined): boolean =>
    TRANSACTION_ID_PATTERN.test(normalizeTransactionId(value));

/**
 * The merchant reference we put in the deep link, so a payment can be matched
 * to an order by eye in the bank statement. UPI `tr` is alphanumeric only, so
 * the order number's dash is stripped: ORD-0423 -> ORD0423.
 */
export const paymentReference = (orderNumber: string | null | undefined): string =>
    String(orderNumber || "").replace(/[^A-Za-z0-9]/g, "");

/**
 * Builds the raw UPI payment URI (without the `upi://` scheme prefix).
 * Use this for QR code generation — the URI is what gets encoded in the QR.
 *
 * @returns the URI string, or null when it couldn't be built safely
 */
export function buildUpiUri({ vpa, payeeName, amount, orderNumber, note }: UpiLinkParams = {}):
    | string
    | null {
    if (!isValidVpa(vpa)) return null;

    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return null;

    const params = new URLSearchParams({
        pa: String(vpa).trim(),
        pn: payeeName || "Pumato",
        am: value.toFixed(2),
        cu: "INR",
    });

    const reference = paymentReference(orderNumber);
    if (reference) params.set("tr", reference);
    params.set("tn", note || (reference ? `Pumato order ${reference}` : "Pumato order"));

    return params.toString();
}

/**
 * Builds a `upi://pay` deep link (for opening the UPI app directly).
 * Kept for any remaining uses; new UI should use the QR code via `buildUpiUri`.
 *
 * @returns the deep link, or null when it couldn't be built safely
 */
export function buildUpiLink({ vpa, payeeName, amount, orderNumber, note }: UpiLinkParams = {}):
    | string
    | null {
    const uri = buildUpiUri({ vpa, payeeName, amount, orderNumber, note });
    return uri ? `upi://pay?${uri}` : null;
}
