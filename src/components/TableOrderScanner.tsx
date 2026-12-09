import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { parseTableOrderLink } from "@/lib/tableOrderLink";

type ScanStatus = "idle" | "starting" | "scanning" | "invalid" | "denied" | "unavailable";
type ScanSession = { stream?: MediaStream; timer?: number };

export function TableOrderScanner({ onRead }: { onRead: (path: string) => void }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ScanStatus>("idle");
  const video = useRef<HTMLVideoElement>(null);
  const current = useRef<ScanSession | null>(null);

  const stop = useCallback(() => {
    const session = current.current;
    current.current = null;
    window.clearTimeout(session?.timer);
    session?.stream?.getTracks().forEach((track) => track.stop());
    if (video.current) video.current.srcObject = null;
  }, []);

  useEffect(() => {
    function pauseInBackground() {
      if (document.hidden && current.current) {
        stop();
        setStatus("idle");
      }
    }
    document.addEventListener("visibilitychange", pauseInBackground);
    return () => {
      document.removeEventListener("visibilitychange", pauseInBackground);
      stop();
    };
  }, [stop]);

  async function start() {
    if (current.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unavailable");
      return;
    }
    const session: ScanSession = {};
    current.current = session;
    setStatus("starting");
    const fail = (error?: unknown) => {
      if (current.current !== session) return;
      stop();
      setStatus(error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "unavailable");
    };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (current.current !== session) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      session.stream = stream;
      stream.getVideoTracks().forEach((track) => track.addEventListener("ended", () => fail(), { once: true }));
      const preview = video.current;
      if (!preview) throw new Error("Camera preview unavailable");
      preview.srcObject = stream;
      const { default: decode } = await import("jsqr");
      if (current.current !== session) return;
      await preview.play();
      if (current.current !== session) return;

      const frame = document.createElement("canvas");
      const pixels = frame.getContext("2d", { willReadFrequently: true });
      if (!pixels) throw new Error("Camera frame unavailable");
      setStatus("scanning");

      const scan = () => {
        if (current.current !== session) return;
        try {
          if (preview.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && preview.videoWidth > 0) {
            const scale = Math.min(1, 720 / Math.max(preview.videoWidth, preview.videoHeight));
            const width = Math.max(1, Math.round(preview.videoWidth * scale));
            const height = Math.max(1, Math.round(preview.videoHeight * scale));
            if (frame.width !== width || frame.height !== height) {
              frame.width = width;
              frame.height = height;
            }
            pixels.drawImage(preview, 0, 0, width, height);
            const result = decode(pixels.getImageData(0, 0, width, height).data, width, height);
            if (result) {
              const path = parseTableOrderLink(result.data.trim());
              if (path) {
                stop();
                onRead(path);
                return;
              }
              setStatus("invalid");
            }
          }
        } catch (error) {
          fail(error);
          return;
        }
        session.timer = window.setTimeout(scan, 180);
      };
      scan();
    } catch (error) {
      fail(error);
    }
  }

  const scanning = status === "scanning" || status === "invalid";
  const problem = status === "denied" || status === "unavailable";

  return (
    <div className="space-y-3">
      <div className={scanning ? "relative aspect-[4/3] overflow-hidden rounded-lg bg-black" : "sr-only"} aria-hidden="true">
        <video ref={video} autoPlay muted playsInline className="h-full w-full object-contain" />
        {scanning && <div className="pointer-events-none absolute inset-8 rounded-lg border border-white/80" />}
      </div>
      {scanning ? (
        status === "invalid"
          ? <p role="status" className="text-sm text-destructive">{t("restaurantTables.qrInvalid")}</p>
          : <p role="status" className="text-sm text-muted-foreground">{t("tableOrder.scanAim")}</p>
      ) : (
        <Button type="button" onClick={() => void start()} disabled={status === "starting"} className="w-full gap-2">
          <Camera className="h-4 w-4" aria-hidden="true" />
          {t(status === "starting" ? "common.loading" : problem ? "common.tryAgain" : "tableOrder.startCamera")}
        </Button>
      )}
      {problem && <p role="alert" className="text-sm text-destructive">
        {t(status === "denied" ? "tableOrder.cameraDenied" : "tableOrder.cameraUnavailable")}
      </p>}
    </div>
  );
}
