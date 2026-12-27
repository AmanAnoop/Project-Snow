"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Button, LoadView } from "@/components/ui";
import { formatInZone } from "@/lib/datetime";
import type { PassState, PassView } from "@/lib/party/code";

const SAYS: Record<Exclude<PassState, "ready">, { title: string; text: string }> = {
  inside: { title: "You're in", text: "Have a good night. Your pass was used and won't open the door again." },
  left: { title: "You've left", text: "To come back in, talk to someone at the door." },
  turned_away: { title: "Talk to your host", text: "The door can't let you in with this pass." },
  removed: { title: "This pass no longer works", text: "Ask the person who invited you." },
  over: { title: "The event is over", text: "Your pass has stopped working." },
  cancelled: { title: "The event was cancelled", text: "Ask the person who invited you what happens instead." },
};

/** A guest's own pass: what to show at the door, and the way home. No account. */
export function GuestPass({ token }: { token: string }) {
  const [view, setView] = useState<PassView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [link, setLink] = useState("");
  const turn = useRef(0);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    setFailed(null);
    const res = await fetch("/api/party/pass", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }), cache: "no-store" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (mine !== turn.current) return;
    if (res?.ok && body) setView(body as PassView);
    else setFailed(typeof body?.error === "string" ? body.error : "Your pass didn't load. Check your connection.");
  }, [token]);

  useEffect(() => {
    setLink(`${window.location.origin}/g/${token}`);
    void load();
    // After the door, or when they pick the phone up again, it shows how things stand now.
    const again = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", again);
    const timer = setInterval(again, 20_000);
    return () => { document.removeEventListener("visibilitychange", again); clearInterval(timer); };
  }, [load, token]);

  async function goHome() {
    setLeaving(true);
    const res = await fetch("/api/party/pass/home", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) }).catch(() => null);
    const body = await res?.json().catch(() => null);
    // The ride page opens whatever happened here. The event's code works there too.
    window.location.assign(typeof body?.href === "string" ? body.href : "/ride");
  }

  if (!view) return <LoadView loading={!failed} error={failed} onRetry={() => void load()}>{null}</LoadView>;
  const says = view.state === "ready" ? null : SAYS[view.state];
  return (
    <div className="flex flex-1 flex-col gap-6">
      {view.event && (
        <header>
          <p className="m-0 text-sm text-muted">{view.startsAt && formatInZone(view.startsAt, "dateTime", view.timeZone ?? undefined)}{view.place ? ` · ${view.place}` : ""}</p>
          <h1 className="m-0 mt-1 text-2xl font-semibold tracking-tight">{view.event}</h1>
        </header>
      )}
      {says ? (
        <section role="status">
          {view.event ? <h2 className="m-0 text-xl font-semibold">{says.title}</h2> : <h1 className="m-0 text-xl font-semibold">{says.title}</h1>}
          <p className="m-0 mt-1 text-sm text-muted">{says.text}</p>
        </section>
      ) : (
        <section className="flex flex-col items-center gap-4 text-center">
          <div className="rounded-lg bg-white p-4">{link && <QRCodeSVG value={link} size={248} level="M" title="Your pass for the door" />}</div>
          <div>
            <h2 className="m-0 text-xl font-semibold">{view.guest}</h2>
            <p className="m-0 mt-1 text-sm text-muted">{view.host ? `Guest of ${view.host}. ` : ""}Show this at the door. It works once.</p>
          </div>
        </section>
      )}
      {failed && <p role="alert" className="m-0 text-sm text-error">{failed} What you see may be out of date.</p>}
      {view.rides && (
        <div className="mt-auto">
          <Button size="lg" variant={view.state === "ready" ? "secondary" : "primary"} className="w-full" loading={leaving} onClick={() => void goHome()}>Get me home</Button>
          <p className="m-0 mt-2 text-center text-[13px] text-muted">A free ride with a sober driver.</p>
        </div>
      )}
    </div>
  );
}
