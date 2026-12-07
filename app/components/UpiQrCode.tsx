"use client";

import { useRef } from "react";
import { Download } from "lucide-react";
import { QRCodeCanvas, QRCodeSVG } from "qrcode.react";

export interface UpiQrCodeProps {
    /** The UPI URI (without scheme) to encode */
    uri: string;
    /** Display size of the on-screen SVG (px) */
    size?: number;
    /** Default filename for the downloaded PNG */
    filename?: string;
}

/** Renders a scannable UPI QR code with a "Save QR" download button.
 *
 * The visible QR is an SVG (crisp on screen). A hidden high-res canvas is
 * kept in sync for PNG export so the downloaded image is usable printed or
 * shared outside the app.
 */
export default function UpiQrCode({ uri, size = 180, filename = "pumato-upi-qr" }: UpiQrCodeProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    const download = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dataUrl = canvas.toDataURL("image/png");
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = `${filename}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    };

    const qrValue = `upi://pay?${uri}`;

    return (
        <div className="flex flex-col items-center gap-3">
            <div className="bg-white p-4 rounded-lg">
                <QRCodeSVG value={qrValue} size={size} level="M" includeMargin={true} />
            </div>
            <button
                onClick={download}
                className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors"
            >
                <Download size={12} />
                Save QR
            </button>
            <QRCodeCanvas
                ref={canvasRef}
                value={qrValue}
                size={1024}
                level="M"
                includeMargin={true}
                style={{ display: "none" }}
            />
        </div>
    );
}
