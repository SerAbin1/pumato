import { formatDeliverySlot } from "@/lib/preOrderSlots";
import { displayOrderNumber } from "@/lib/formatters";
import { customerStatusLabel } from "@/lib/orderHistory";
import type { CartItem, UserDetails } from "@/lib/types";

export interface WhatsAppTotals {
    itemTotal: number;
    deliveryCharge: number;
    finalTotal: number;
    discount?: number;
    couponCode?: string | null;
    orderNumber?: string;
    deliverySlot?: Parameters<typeof formatDeliverySlot>[0];
    paymentQR?: string;
    upiId?: string;
}

interface CustomLink {
    type: string;
    link: string;
}

/**
 * Formats user order details into a structured WhatsApp message string.
 * @returns URL encoded WhatsApp message string
 */
/** A cart line as the message reads it. */
type MessageLine = Pick<
    CartItem,
    "name" | "quantity" | "price" | "unitPrice" | "restaurantName" | "variant" | "addons"
>;

export const formatWhatsAppMessage = (
    cartItems: MessageLine[],
    userDetails: Partial<UserDetails>,
    totals: WhatsAppTotals
): string => {
    const { name, phone, address, campus } = userDetails;
    const { itemTotal, deliveryCharge, finalTotal } = totals;

    let message = `*New Order from Pumato* 🍅\n\n`;
    if (totals.orderNumber) message += `*Order No: ${totals.orderNumber}*\n\n`;
    message += `*Customer Details:*\n`;
    message += `Name: ${name}\n`;
    message += `Phone: ${phone}\n`;
    message += `Hostel: ${address}\n\n`;
    if (campus) message += `*Campus: ${campus}*\n`;

    if (totals.deliverySlot) {
        message += `*Delivery Slot: ${formatDeliverySlot(totals.deliverySlot)}*\n`;
    }

    message += `*Order Details:*\n`;
    const groupedItems = cartItems.reduce<Record<string, MessageLine[]>>((acc, item) => {
        const rName = item.restaurantName?.trim() || "Other Items";
        if (!acc[rName]) acc[rName] = [];
        acc[rName].push(item);
        return acc;
    }, {});

    Object.keys(groupedItems).forEach((rName) => {
        message += `\n*${rName}*\n`;
        groupedItems[rName].forEach((item, index) => {
            const unitPrice =
                typeof item.unitPrice === "number" ? item.unitPrice : Number(item.price) || 0;
            let label = item.name;
            if (item.variant && item.variant.name) {
                label += ` (${item.variant.name})`;
            }
            if (item.addons && item.addons.length > 0) {
                label += ` + ${item.addons.map((a) => a.name).join(", ")}`;
            }
            message += `${index + 1}. ${label} x ${item.quantity} - ₹${unitPrice * item.quantity}\n`;
        });
    });

    message += `\n----------------\n`;
    message += `Item Total: ₹${itemTotal}\n`;
    message += `Delivery Charge: ₹${deliveryCharge}\n`;
    if ((totals.discount ?? 0) > 0) {
        message += `Discount (${totals.couponCode || "APPLIED"}): -₹${totals.discount}\n`;
    }
    message += `*Grand Total: ₹${finalTotal}*\n`;
    message += `----------------\n`;

    if (userDetails.instructions) {
        message += `*Instructions:*\n`;
        message += `${userDetails.instructions}\n`;
    }

    if (totals.paymentQR || totals.upiId) {
        message += `\n💳 *Payment Details:*\n`;
        if (totals.upiId) {
            message += `UPI ID: ${totals.upiId}\n`;
        }
        if (totals.paymentQR) {
            message += `QR Code: ${totals.paymentQR}\n`;
        }
        message += `\n🛑Please share the payment screenshot here for confirmation.🛑`;
    }

    return encodeURIComponent(message);
};

/** What the Help button reads from an order. */
export interface OrderHelpLine {
    name: string;
    quantity: number;
    restaurantName?: string;
    variant?: { name?: string | null } | null;
    addons?: { name: string }[] | null;
}

export interface OrderHelpOrder {
    name?: string;
    orderNumber?: string;
    id?: string;
    status?: string;
    items?: OrderHelpLine[];
    finalTotal?: number | string;
    campus?: string;
    address?: string;
    deliverySlot?: WhatsAppTotals["deliverySlot"];
}

/**
 * Formats an order into a prefilled support message, so the customer doesn't
 * have to retype the order details when they reach out on WhatsApp.
 * @returns URL encoded WhatsApp message string
 */
export const formatOrderHelpMessage = (order: OrderHelpOrder): string => {
    const { campus, address, items = [] } = order;

    let message = `*Order Help Request* 🙋\n\n`;
    message += `*Order No: ${displayOrderNumber(order)}*\n`;
    message += `Status: ${customerStatusLabel(order.status)}\n`;

    if (items.length > 0) {
        message += `\n*Order Details:*\n`;
        items.forEach((item, index) => {
            let label = item.name;
            if (item.variant?.name) label += ` (${item.variant.name})`;
            if (item.addons && item.addons.length > 0) {
                label += ` + ${item.addons.map((a) => a.name).join(", ")}`;
            }
            message += `${index + 1}. ${label} x ${item.quantity}`;
            if (item.restaurantName) message += ` - ${item.restaurantName}`;
            message += `\n`;
        });
        message += `\n*Total: ₹${order.finalTotal ?? 0}*\n`;
    }

    if (campus || address) {
        message += `\n*Delivery:*\n`;
        if (campus) message += `Campus: ${campus}\n`;
        if (address) message += `Address: ${address}\n`;
    }

    if (order.deliverySlot) {
        message += `*Delivery Slot: ${formatDeliverySlot(order.deliverySlot)}*\n`;
    }

    message += `\nPlease help me with this order.`;

    return encodeURIComponent(message);
};

/**
 * Formats an order into a prefilled message for an admin reaching out to a
 * customer on WhatsApp. Slightly different tone from the customer-facing help
 * message.
 * @returns URL encoded WhatsApp message string
 */
export const formatAdminOrderMessage = (order: OrderHelpOrder): string => {
    const { campus, address, items = [], name } = order as OrderHelpOrder & { name?: string };

    let message = `Hi${name ? ` ${name}` : ""}! Regarding your order 🍅\n\n`;
    message += `*Order No: ${displayOrderNumber(order)}*\n`;
    message += `Status: ${customerStatusLabel(order.status)}\n`;

    if (items.length > 0) {
        message += `\n*Order Details:*\n`;
        items.forEach((item, index) => {
            let label = item.name;
            if (item.variant?.name) label += ` (${item.variant.name})`;
            if (item.addons && item.addons.length > 0) {
                label += ` + ${item.addons.map((a) => a.name).join(", ")}`;
            }
            message += `${index + 1}. ${label} x ${item.quantity}`;
            if (item.restaurantName) message += ` - ${item.restaurantName}`;
            message += `\n`;
        });
        message += `\n*Total: ₹${order.finalTotal ?? 0}*\n`;
    }

    if (campus || address) {
        message += `\n*Delivery:*\n`;
        if (campus) message += `Campus: ${campus}\n`;
        if (address) message += `Address: ${address}\n`;
    }

    if (order.deliverySlot) {
        message += `*Delivery Slot: ${formatDeliverySlot(order.deliverySlot)}*\n`;
    }

    message += `\nPlease reply here so we can assist you with this order.`;

    return encodeURIComponent(message);
};

// Fallback number used by laundry page
export const LAUNDRY_NUMBER = "919048086503";

/**
 * Formats a seller's marketplace listing request into a WhatsApp message for the admin.
 * @returns URL encoded WhatsApp message string
 */
export const formatMarketplaceRequestMessage = (request: {
    itemName?: string;
    askingPrice?: number | string;
    campus?: string;
    description?: string;
    sellerName: string;
    sellerWhatsApp: string;
    customLinks?: CustomLink[];
}): string => {
    const { itemName, askingPrice, campus, description, sellerName, sellerWhatsApp, customLinks } =
        request;

    let message = `*New Marketplace Listing Request*\n\n`;
    if (itemName) message += `Item: ${itemName}\n`;
    if (askingPrice) message += `Asking Price: ₹${askingPrice}\n`;
    if (campus) message += `Campus: ${campus}\n\n`;
    if (description) {
        message += `Description:\n${description}\n\n`;
    }
    message += `Seller: ${sellerName}\n`;
    message += `Seller WhatsApp: ${sellerWhatsApp}\n`;

    if (customLinks && customLinks.length > 0) {
        message += `Links:\n`;
        customLinks.forEach((link, index) => {
            message += `${index + 1}. ${link.type}: ${link.link}\n`;
        });
    }

    return encodeURIComponent(message);
};

/**
 * Formats a buyer's offer on a marketplace listing into a WhatsApp message for the seller.
 * @param willingPrice - the price the buyer is offering
 * @returns URL encoded WhatsApp message string
 */
export const formatMarketplaceOfferMessage = (
    listing: { itemName?: string; askingPrice?: number | string },
    willingPrice: number | string
): string => {
    let message = `Hi! I'm interested in your listing on Pumato Marketplace:\n\n`;
    message += `*${listing.itemName}*\n`;
    message += `Asking price: ₹${listing.askingPrice}\n`;
    message += `I'd like to offer: ₹${willingPrice}\n`;

    return encodeURIComponent(message);
};
