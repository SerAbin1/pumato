"use client";

import { useCallback, useState, useEffect } from "react";
import { db } from "@/lib/firebase";
import { collection, getDocs, query, orderBy } from "firebase/firestore";
import { COLLECTIONS, DEFAULT_CAMPUS_CONFIG } from "@/lib/constants";
import { manageNotifications } from "@/lib/functions";
import { NOTIFICATION_ROLES } from "@/lib/schemas";
import toast from "react-hot-toast";
import { Bell, Send, RefreshCw, Users, Link } from "lucide-react";

type Role = (typeof NOTIFICATION_ROLES)[number];

export default function NotificationsTab() {
    const [history, setHistory] = useState<
        Array<{
            id: string;
            title: string;
            status: string;
            recipientCount: number;
            sentCount: number;
            failedCount: number;
            createdAt: string;
        }>
    >([]);

    const [loadingHistory, setLoadingHistory] = useState(true);

    // Composer state
    const [title, setTitle] = useState("");
    const [body, setBody] = useState("");
    const [targetUrl, setTargetUrl] = useState("");
    const [imageUrl, setImageUrl] = useState("");
    const [selectedRoles, setSelectedRoles] = useState<Role[]>([]);
    const [selectedCampuses, setSelectedCampuses] = useState<string[]>([]);
    const [sending, setSending] = useState(false);
    const [audienceCount, setAudienceCount] = useState<number | null>(null);
    const [previewing, setPreviewing] = useState(false);

    const fetchHistory = useCallback(async () => {
        setLoadingHistory(true);
        try {
            const snap = await getDocs(
                query(collection(db, COLLECTIONS.NOTIFICATIONS), orderBy("createdAt", "desc"))
            );
            setHistory(
                snap.docs.map((d) => {
                    const data = d.data() as Record<string, unknown>;
                    const createdAt =
                        typeof data.createdAt === "string"
                            ? data.createdAt
                            : data.createdAt &&
                                typeof (data.createdAt as Record<string, unknown>).toDate ===
                                    "function"
                              ? (data.createdAt as { toDate: () => Date }).toDate().toISOString()
                              : "";
                    return {
                        id: d.id,
                        title: typeof data.title === "string" ? data.title : "",
                        status: typeof data.status === "string" ? data.status : "",
                        recipientCount: Number(data.recipientCount ?? 0),
                        sentCount: Number(data.sentCount ?? 0),
                        failedCount: Number(data.failedCount ?? 0),
                        createdAt,
                    };
                })
            );
        } catch (error) {
            console.error("Failed to load notification history:", error);
            toast.error("Failed to load notification history");
        } finally {
            setLoadingHistory(false);
        }
    }, []);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void fetchHistory();
    }, [fetchHistory]);

    const toggleRole = (role: Role) => {
        setSelectedRoles((prev) =>
            prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
        );
        setAudienceCount(null);
    };

    const toggleCampus = (campusId: string) => {
        setSelectedCampuses((prev) =>
            prev.includes(campusId) ? prev.filter((c) => c !== campusId) : [...prev, campusId]
        );
        setAudienceCount(null);
    };

    const previewAudience = async () => {
        if (!title.trim() || !body.trim()) {
            toast.error("Title and message are required.");
            return;
        }
        setPreviewing(true);
        try {
            const { data } = await manageNotifications<{ recipientCount: number }>({
                action: "preview",
                title,
                body,
                targetUrl,
                imageUrl,
                roles: selectedRoles,
                campuses: selectedCampuses,
            });
            setAudienceCount(data.recipientCount);
            toast(`Audience: ${data.recipientCount} device${data.recipientCount === 1 ? "" : "s"}`);
        } catch (error) {
            console.error("Preview failed:", error);
            toast.error("Failed to preview audience");
        } finally {
            setPreviewing(false);
        }
    };

    const sendNotification = async () => {
        if (!title.trim() || !body.trim()) {
            toast.error("Title and message are required.");
            return;
        }
        setSending(true);
        try {
            const { data } = await manageNotifications<{
                sent: number;
                recipientCount: number;
                failedCount: number;
                notificationId: string;
            }>({
                action: "send",
                title,
                body,
                targetUrl,
                imageUrl,
                roles: selectedRoles,
                campuses: selectedCampuses,
            });
            const { sent, recipientCount, failedCount } = data;
            setSending(false);
            setTitle("");
            setBody("");
            setTargetUrl("");
            setImageUrl("");
            setSelectedRoles([]);
            setSelectedCampuses([]);
            setAudienceCount(null);
            toast(
                `Sent to ${sent} of ${recipientCount} device${
                    recipientCount === 1 ? "" : "s"
                }${failedCount > 0 ? ` (${failedCount} failed)` : ""}`
            );
            void fetchHistory();
        } catch (error) {
            setSending(false);
            console.error("Send failed:", error);
            toast.error("Failed to send notification");
        }
    };

    const statusColor = (status: string) => {
        switch (status) {
            case "sent":
                return "text-green-400";
            case "failed":
                return "text-red-400";
            default:
                return "text-gray-400";
        }
    };

    return (
        <div className="space-y-8">
            {/* Composer */}
            <div className="bg-white/5 border border-white/10 rounded-3xl p-6 md:p-8">
                <div className="flex items-center gap-2 mb-6">
                    <Bell size={20} className="text-orange-500" />
                    <h2 className="text-lg font-bold text-white">Send a notification</h2>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                        <label htmlFor="notif-title" className="text-sm text-gray-400 font-medium">
                            Title
                        </label>
                        <input
                            id="notif-title"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder="e.g. Dining hall hours change"
                            className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-orange-500 transition-colors"
                        />
                    </div>
                    <div className="space-y-2">
                        <label htmlFor="notif-body" className="text-sm text-gray-400 font-medium">
                            Message
                        </label>
                        <textarea
                            id="notif-body"
                            value={body}
                            onChange={(e) => setBody(e.target.value)}
                            rows={4}
                            placeholder="What would you like everyone to know?"
                            className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-orange-500 transition-colors"
                        />
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-6">
                    <div className="space-y-2">
                        <label htmlFor="notif-link" className="text-sm text-gray-400 font-medium">
                            Link (optional)
                        </label>
                        <input
                            id="notif-link"
                            value={targetUrl}
                            onChange={(e) => setTargetUrl(e.target.value)}
                            placeholder="/delivery"
                            className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-orange-500 transition-colors"
                        />
                        <p className="text-xs text-gray-500">Internal path starting with /</p>
                    </div>
                    <div className="space-y-2">
                        <label htmlFor="notif-image" className="text-sm text-gray-400 font-medium">
                            Image (optional)
                        </label>
                        <input
                            id="notif-image"
                            value={imageUrl}
                            onChange={(e) => setImageUrl(e.target.value)}
                            placeholder="https://example.com/image.png"
                            className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-orange-500 transition-colors"
                        />
                        <p className="text-xs text-gray-500">https:// image URL</p>
                    </div>
                </div>

                {/* Audience */}
                <div className="mt-8 border-t border-white/10 pt-6">
                    <div className="flex items-center gap-2 mb-4">
                        <Users size={18} className="text-orange-500" />
                        <h3 className="text-sm font-bold text-white">Audience</h3>
                    </div>
                    <p className="text-xs text-gray-500 mb-4">
                        Leave both empty to send to everyone with notifications enabled.
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <label className="text-xs text-gray-500 font-medium uppercase tracking-wider">
                                By role
                            </label>
                            <div className="flex flex-wrap gap-2">
                                {NOTIFICATION_ROLES.map((role) => {
                                    const active = selectedRoles.includes(role);
                                    return (
                                        <button
                                            key={role}
                                            onClick={() => toggleRole(role)}
                                            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                                                active
                                                    ? "bg-orange-600 border-orange-600 text-white"
                                                    : "bg-white/5 border-white/10 text-gray-300 hover:text-white"
                                            }`}
                                        >
                                            {role}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                        <div className="space-y-2">
                            <label className="text-xs text-gray-500 font-medium uppercase tracking-wider">
                                By campus
                            </label>
                            <div className="flex flex-wrap gap-2">
                                {DEFAULT_CAMPUS_CONFIG.map((campus) => {
                                    const active = selectedCampuses.includes(campus.id);
                                    return (
                                        <button
                                            key={campus.id}
                                            onClick={() => toggleCampus(campus.id)}
                                            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                                                active
                                                    ? "bg-orange-600 border-orange-600 text-white"
                                                    : "bg-white/5 border-white/10 text-gray-300 hover:text-white"
                                            }`}
                                        >
                                            {campus.name}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>

                    {audienceCount != null && (
                        <div className="mt-4 flex items-center gap-2 text-sm">
                            <RefreshCw size={14} className="text-gray-400" />
                            <span
                                className={`font-medium ${previewing ? "text-orange-500 animate-pulse" : "text-green-400"}`}
                            >
                                {previewing
                                    ? "Counting…"
                                    : `${audienceCount} device${audienceCount === 1 ? "" : "s"} will receive this`}
                            </span>
                        </div>
                    )}
                </div>

                {/* Send bar */}
                <div className="mt-8 pt-6 border-t border-white/10 flex items-center justify-between gap-4">
                    <button
                        onClick={previewAudience}
                        disabled={previewing || !title.trim() || !body.trim()}
                        className="flex items-center gap-2 px-5 py-3 rounded-xl bg-white/10 border border-white/20 text-white text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed hover:bg-white/20 transition-colors"
                    >
                        <RefreshCw size={16} /> Preview audience
                    </button>
                    <button
                        onClick={sendNotification}
                        disabled={sending || !title.trim() || !body.trim()}
                        className="flex items-center gap-2 px-6 py-3 rounded-xl bg-orange-600 text-white text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed hover:bg-orange-500 shadow-lg shadow-orange-900/30 transition-colors"
                    >
                        {sending ? (
                            "Sending…"
                        ) : (
                            <>
                                <Send size={18} /> Send now
                            </>
                        )}
                    </button>
                </div>
            </div>

            {/* History */}
            <div className="bg-white/5 border border-white/10 rounded-3xl p-6 md:p-8">
                <div className="flex items-center gap-2 mb-6">
                    <Link size={20} className="text-orange-500" />
                    <h2 className="text-lg font-bold text-white">Send history</h2>
                    <span className="ml-auto text-xs text-gray-500">
                        Push notifications only — no in-app inbox.
                    </span>
                </div>

                {loadingHistory ? (
                    <p className="text-gray-400">Loading history…</p>
                ) : history.length === 0 ? (
                    <p className="text-gray-400">No notifications sent yet.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="border-b border-white/10 text-xs text-gray-500 uppercase tracking-wider">
                                    <th className="pb-4 font-bold text-white">Notification</th>
                                    <th className="pb-4 text-right">Audience</th>
                                    <th className="pb-4 text-right">Sent</th>
                                    <th className="pb-4 text-right">Failed</th>
                                    <th className="pb-4 text-right">Status</th>
                                    <th className="pb-4 text-right">Sent at</th>
                                </tr>
                            </thead>
                            <tbody>
                                {history.map((item) => (
                                    <tr
                                        key={item.id}
                                        className="border-b border-white/5 last:border-0"
                                    >
                                        <td className="py-4 text-sm text-white whitespace-pre-wrap break-words max-w-[30rem]">
                                            {item.title}
                                        </td>
                                        <td className="py-4 text-sm text-right text-gray-300">
                                            {item.recipientCount}
                                        </td>
                                        <td className="py-4 text-sm text-right text-green-400">
                                            {item.sentCount}
                                        </td>
                                        <td className="py-4 text-sm text-right text-red-400">
                                            {item.failedCount}
                                        </td>
                                        <td className="py-4 text-sm text-right">
                                            <span
                                                className={`px-2 py-1 rounded-lg text-xs font-bold border ${statusColor(item.status)} border-current`}
                                            >
                                                {item.status}
                                            </span>
                                        </td>
                                        <td className="py-4 text-sm text-right text-gray-500">
                                            {item.createdAt
                                                ? new Date(item.createdAt).toLocaleString()
                                                : ""}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
