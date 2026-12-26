import { useEffect, useRef, useState } from "react";
import { Icon, Modal } from "../components.tsx";
import { STILL_HERE, useApp } from "../context.tsx";
import type { MessageKey } from "../i18n/index.ts";

const MAX_SIDE = 1280;
/** The same code counts again only after it leaves the camera for this long. */
const GONE_AFTER = 900;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** What to show after a code. Without it the camera closes. */
export type OnCode = (code: string) => Promise<string | null>;

/** Android always has the camera; on Windows the button appears only when there is one. */
function useHasCamera(): boolean {
  const { platform } = useApp();
  const [found, setFound] = useState(platform.canTakePhoto);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (platform.canTakePhoto || !media) return;
    const look = () => media.enumerateDevices().then((all) => setFound(all.some((one) => one.kind === "videoinput")), console.error);
    void look();
    media.addEventListener("devicechange", look);
    return () => media.removeEventListener("devicechange", look);
  }, [platform]);
  return found;
}

export function ScanButton({ onCode, onOpen }: { onCode: OnCode; onOpen?(): void }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  if (!useHasCamera()) return null;
  return (
    <>
      <button type="button" className="button icon-only" aria-label={t("scan")} title={t("scan")} onClick={() => { onOpen?.(); setOpen(true); }}><Icon name="scan" /></button>
      {open && <Scanner onCode={onCode} onClose={() => setOpen(false)} />}
    </>
  );
}

function beep(sound: AudioContext) {
  const tone = sound.createOscillator();
  const volume = sound.createGain();
  volume.gain.value = 0.08;
  tone.frequency.value = 1400;
  tone.connect(volume).connect(sound.destination);
  tone.start();
  tone.stop(sound.currentTime + 0.09);
}

const reasonOf = (error: unknown): MessageKey => {
  const name = error instanceof DOMException ? error.name : "";
  return name === "NotAllowedError" ? "scan_denied" : name === "NotFoundError" || name === "OverconstrainedError" ? "scan_no_camera" : "scan_failed";
};

/** Reads codes with the camera. The picture never leaves the device and is never saved. */
function Scanner({ onCode, onClose }: { onCode: OnCode; onClose(): void }) {
  const { t } = useApp();
  const video = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState<{ key: MessageKey } | { text: string }>({ key: "scan_starting" });
  const [failed, setFailed] = useState(false);
  const [track, setTrack] = useState<MediaStreamTrack | null>(null);
  const [light, setLight] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The loop below lives longer than one drawing.
  const latest = useRef({ onCode, onClose, trouble: "" });
  latest.current = { onCode, onClose, trouble: t("error_load") };

  useEffect(() => {
    let alive = true;
    let stream: MediaStream | null = null;
    const sound = new AudioContext();
    const again = () => { if (document.visibilityState === "visible" && stream?.getTracks().some((one) => one.readyState === "ended")) setAttempt((n) => n + 1); };
    document.addEventListener("visibilitychange", again);

    async function work() {
      const reader = import("../scan.ts");
      reader.catch(() => undefined);
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: MAX_SIDE }, height: { ideal: 720 } },
      });
      if (!alive) return;
      const view = video.current!;
      view.srcObject = stream;
      await view.play();
      setTrack(stream.getVideoTracks()[0] ?? null);
      const { readCode } = await reader;
      if (!alive) return;
      setMessage({ key: "scan_hint" });

      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      let candidate: string | null = null;
      let done = null as { code: string; seen: number } | null;
      while (alive) {
        if (view.videoWidth) {
          const scale = Math.min(1, MAX_SIDE / Math.max(view.videoWidth, view.videoHeight));
          canvas.width = Math.round(view.videoWidth * scale);
          canvas.height = Math.round(view.videoHeight * scale);
          context.drawImage(view, 0, 0, canvas.width, canvas.height);
          const code = await readCode(context.getImageData(0, 0, canvas.width, canvas.height));
          if (!alive) return;
          const now = performance.now();
          if (done && now - done.seen > GONE_AFTER) done = null;
          if (code && code === done?.code) done.seen = now;
          // Two equal readings in a row, so a blurred picture never becomes another product.
          else if (code && code === candidate) {
            beep(sound);
            window.dispatchEvent(new Event(STILL_HERE));
            const text = await latest.current.onCode(code).catch((error: unknown) => {
              console.error(error);
              return latest.current.trouble;
            });
            if (!alive) return;
            if (text === null) return latest.current.onClose();
            setMessage({ text });
            done = { code, seen: performance.now() };
          }
          candidate = code;
        }
        await pause(70);
      }
    }
    work().catch((error: unknown) => {
      if (!alive) return;
      console.warn(error);
      setMessage({ key: reasonOf(error) });
      setFailed(true);
    }).finally(() => { if (!alive) stream?.getTracks().forEach((one) => one.stop()); });

    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", again);
      stream?.getTracks().forEach((one) => one.stop());
      void sound.close();
    };
  }, [attempt]);

  const hasLight = Boolean(track && (track.getCapabilities?.() as { torch?: boolean } | undefined)?.torch);
  const turn = () => {
    const next = !light;
    track?.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] }).then(() => setLight(next), console.warn);
  };
  return (
    <Modal title={t("scan_title")} wide onClose={onClose}>
      {!failed && <div className="scanner"><video ref={video} muted playsInline aria-hidden="true" /></div>}
      <p className="scan-message" aria-live="polite">{"key" in message ? t(message.key) : message.text}</p>
      <div className="actions">
        {hasLight && !failed && <button type="button" className="button" aria-pressed={light} onClick={turn}>{t("scan_light")}</button>}
        {failed && <button type="button" className="button" onClick={() => { setFailed(false); setMessage({ key: "scan_starting" }); setAttempt(attempt + 1); }}>{t("retry")}</button>}
        <button type="button" className="button primary" onClick={onClose}>{t("close")}</button>
      </div>
    </Modal>
  );
}
