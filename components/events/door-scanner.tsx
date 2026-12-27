"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserQRCodeReader, type IScannerControls } from "@zxing/browser";
import { Camera, Check, Info, X } from "lucide-react";
import { Avatar, Button } from "@/components/ui";
import { cameraProblem, codeOwner, type DoorAnswer } from "@/lib/event-door";

/** A green or yellow answer clears itself. A red one stays until it is tapped. */
const CLEAR_MS = 2200;
/** The same phone still in view isn't read again for this long. */
const SAME_PERSON_MS = 8000;

interface Props {
  /** Sends the code to the server and returns what it said. */
  onCode: (code: string) => Promise<DoorAnswer>;
  timeOf: (iso: string | null) => string;
  onUseList: () => void;
  /** Shown under a yellow "hold" answer, for someone who may decide. */
  onDecide?: () => void;
  /** Also a sound, or anything else, for each answer. */
  onAnswer?: (answer: DoorAnswer) => void;
  className?: string;
}

/** Opens the camera at once and shows one large answer for each ticket. */
export function DoorScanner({ onCode, timeOf, onUseList, onDecide, onAnswer, className = "h-[56vh] min-h-80 rounded-xl" }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<"opening" | "on" | "off">("opening");
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [checking, setChecking] = useState(false);
  const [answer, setAnswer] = useState<DoorAnswer | null>(null);

  // The camera keeps running while the list behind it changes, so it always
  // calls the newest handler instead of the one it started with.
  const onCodeRef = useRef(onCode);
  useEffect(() => { onCodeRef.current = onCode; }, [onCode]);
  const onAnswerRef = useRef(onAnswer);
  useEffect(() => { onAnswerRef.current = onAnswer; }, [onAnswer]);
  const busy = useRef(false);
  const lastRead = useRef({ owner: "", at: 0 });
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = null;
    setAnswer(null);
    busy.current = false;
  }, []);

  const read = useCallback(async (code: string) => {
    const owner = codeOwner(code);
    if (busy.current || (lastRead.current.owner === owner && Date.now() - lastRead.current.at < SAME_PERSON_MS)) return;
    busy.current = true;
    setChecking(true);
    const said = await onCodeRef.current(code);
    setChecking(false);
    setAnswer(said);
    onAnswerRef.current?.(said);
    if (said.state === "in" || said.state === "already") {
      lastRead.current = { owner, at: Date.now() };
      if (!onAnswerRef.current) navigator.vibrate?.(80);
      clearTimer.current = setTimeout(clear, CLEAR_MS);
    } else {
      // Not saved: the same ticket can be tried again as soon as this is closed.
      lastRead.current = { owner: "", at: 0 };
      if (!onAnswerRef.current) navigator.vibrate?.([120, 80, 120]);
    }
  }, [clear]);

  useEffect(() => {
    let closed = false;
    let controls: IScannerControls | null = null;
    setCamera("opening");
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera support");
        const reader = new BrowserQRCodeReader(undefined, { delayBetweenScanAttempts: 150, delayBetweenScanSuccess: 300 });
        controls = await reader.decodeFromConstraints(
          { video: { facingMode: "environment" } },
          videoRef.current ?? undefined,
          (result) => { if (result && !closed) void read(result.getText()); },
        );
        if (closed) controls.stop();
        else setCamera("on");
      } catch (error) {
        if (closed) return;
        setProblem(cameraProblem(error));
        setCamera("off");
      }
    })();
    return () => {
      closed = true;
      controls?.stop();
    };
  }, [attempt, read]);

  // Phones stop the camera when the browser is put away. Open it again.
  useEffect(() => {
    const video = videoRef.current;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const track = (video?.srcObject as MediaStream | null)?.getVideoTracks()[0];
      if (track?.readyState === "ended") setAttempt((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      if (clearTimer.current) clearTimeout(clearTimer.current);
    };
  }, []);

  return (
    <div className={`relative overflow-hidden bg-black ${className}`}>
      <video ref={videoRef} playsInline muted aria-label="Camera" className="h-full w-full object-cover" />

      {camera === "on" && !answer && (
        <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-52 w-52 rounded-xl border-2 border-white/80" />
        </div>
      )}
      {camera !== "off" && !answer && (
        <p role="status" className="absolute inset-x-0 bottom-0 m-0 bg-black/60 p-3 text-center text-sm font-medium text-white">
          {checking ? "Checking…" : camera === "opening" ? "Opening the camera" : "Point at their ticket"}
        </p>
      )}

      {camera === "off" && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center text-white">
          <Camera size={32} aria-hidden />
          <p className="m-0 max-w-xs text-sm">{problem}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button className="min-h-11" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>Try the camera again</Button>
            <Button className="min-h-11" variant="secondary" onClick={onUseList}>Check in by name</Button>
          </div>
        </div>
      )}

      {answer && <BigAnswer answer={answer} timeOf={timeOf} onClose={clear} onUseList={() => { clear(); onUseList(); }} onDecide={onDecide && (() => { clear(); onDecide(); })} />}
    </div>
  );
}

function BigAnswer({ answer, timeOf, onClose, onUseList, onDecide }: {
  answer: DoorAnswer;
  timeOf: (iso: string | null) => string;
  onClose: () => void;
  onUseList: () => void;
  onDecide?: () => void;
}) {
  if (answer.state === "hold") {
    return (
      <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-yellow-400 p-6 text-center text-black">
        <Info size={72} strokeWidth={2.5} aria-hidden />
        <p className="m-0 text-3xl font-semibold">{answer.title}</p>
        {answer.name && <p className="m-0 text-xl font-medium">{answer.name}</p>}
        <p className="m-0 max-w-xs text-base">{answer.message}</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <Button className="min-h-11" variant="secondary" onClick={onClose}>Next person</Button>
          {onDecide && <Button className="min-h-11" variant="secondary" onClick={onDecide}>Decide</Button>}
        </div>
      </div>
    );
  }
  if (answer.state === "in" || answer.state === "already") {
    const isNew = answer.state === "in";
    return (
      <button
        type="button"
        onClick={onClose}
        className={"absolute inset-0 flex w-full flex-col items-center justify-center gap-3 border-0 p-6 text-center " + (isNew ? "bg-green-700 text-white" : "bg-yellow-400 text-black")}
      >
        <span role="status" className="flex flex-col items-center gap-3">
          {isNew ? <Check size={72} strokeWidth={3} aria-hidden /> : <Info size={72} strokeWidth={2.5} aria-hidden />}
          <span className="text-3xl font-semibold">{isNew ? "Checked in" : "Already in"}</span>
          <span className="flex items-center gap-2 text-xl font-medium">
            <Avatar name={answer.name ?? "Guest"} src={answer.photoUrl} size="md" />
            {answer.name ?? "Guest"}
          </span>
          {isNew && answer.points > 0 && <span className="text-base">+{answer.points} points</span>}
          {!isNew && answer.at && <span className="text-base">Since {timeOf(answer.at)}</span>}
        </span>
      </button>
    );
  }
  const unsure = answer.state === "unknown";
  return (
    <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-red-700 p-6 text-center text-white">
      <X size={72} strokeWidth={3} aria-hidden />
      <p className="m-0 text-3xl font-semibold">{unsure ? "Not saved yet" : "Not checked in"}</p>
      <p className="m-0 max-w-xs text-base">
        {answer.state === "refused" ? answer.message : "No answer from the server. Check your connection, then scan again."}
      </p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <Button className="min-h-11" variant="secondary" onClick={onClose}>Scan again</Button>
        <Button className="min-h-11" variant="secondary" onClick={onUseList}>Check in by name</Button>
      </div>
    </div>
  );
}
