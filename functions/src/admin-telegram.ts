/**
 * Rides' admin audit line. Set TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID
 * on the functions runtime (`firebase functions:secrets:set` or env) to turn it
 * on; without them the message is skipped rather than failing a ride update.
 */

const TELEGRAM_API = "https://api.telegram.org";

export async function notifyAdminTelegram(text: string): Promise<void> {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID;
    if (!token || !chatId) {
        console.warn("Admin telegram isn't configured; skipping ride log:", text);
        return;
    }
    try {
        const response = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: chatId, text }),
        });
        if (!response.ok) {
            console.error(`Admin telegram rejected the log: ${response.status}`);
        }
    } catch (error) {
        console.error("Couldn't send the admin telegram log:", error);
    }
}
