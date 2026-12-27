"use client";

import { useRef, useState } from "react";
import { Navigation } from "lucide-react";
import { Button, Input, Modal } from "@/components/ui";
import { RideHelp } from "@/components/rides/ride-help";
import { useDriveSharing } from "@/hooks/use-drive-sharing";
import { useRidePolling } from "@/hooks/use-ride-polling";
import { rideCall } from "@/lib/rides/client";
import type { DriverView } from "@/lib/rides/driver-view";
import { DEFAULT_RIDE_SETTINGS } from "@/lib/rides/settings";

const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);
const big = "h-14 w-full text-base";

function Directions({ to }: { to: { address: string; lat: number | null; lng: number | null } }) {
  const place = to.lat === null || to.lng === null ? to.address : `${to.lat},${to.lng}`;
  return (
    <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`} target="_blank" rel="noopener noreferrer"
      className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full border border-border px-4 text-sm font-semibold text-foreground no-underline">
      <Navigation size={16} aria-hidden /> Directions
    </a>
  );
}

/** One thing to do at a time, with one big button. `path` and `ask` say which driver: a member's event, or an outside driver's own key. */
export function DriverScreen({ path, ask, signUp }: { path: string; ask: object; signUp?: { name: string; phone: string } }) {
  const { data, refresh, minutesOld } = useRidePolling<{ drive: DriverView | null }>(path, { ...ask, action: "view" });
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [trouble, setTrouble] = useState(false);
  // Known at once, so a second tap in the same moment sends nothing.
  const sending = useRef(false);
  const stage = data?.drive?.stage;
  const hidden = useDriveSharing(stage === "to_pickup" || stage === "boarding" || stage === "driving", (lat, lng) => { void rideCall(path, { ...ask, action: "place", lat, lng }); });

  async function send(body: { action: string; requestId?: string } & Record<string, unknown>) {
    if (sending.current) return false;
    sending.current = true;
    setBusy(body.requestId ? `${body.action} ${body.requestId}` : body.action);
    setProblem(null);
    const answer = await rideCall(path, { ...ask, ...body });
    if (!answer.ok) setProblem(answer.error);
    await refresh();
    sending.current = false;
    setBusy(null);
    return answer.ok;
  }

  if (!data) return <p className="text-sm text-muted">Opening…</p>;
  const { drive } = data;
  const error = problem && <p role="alert" className="text-sm font-medium text-error">{problem}</p>;
  if (!drive || drive.ended) return signUp ? <><SignUp known={signUp} busy={busy !== null} onSend={(offer) => send({ action: "sign_up", ...offer })} />{error}</> : <p className="text-sm">You aren&apos;t driving for this event.</p>;

  const waitMinutes = drive.no_show_minutes ?? DEFAULT_RIDE_SETTINGS.noShowMinutes;
  const waitMs = waitMinutes * 60_000;
  return (
    <div className="space-y-6">
      <div role="status" aria-live="polite" className="space-y-1">
        <p className="text-sm text-muted">{drive.event_title}</p>
        <h1 className="text-[26px] font-semibold leading-tight tracking-tight">{heading(drive)}</h1>
        {minutesOld > 0 && <p className="text-sm text-muted">No connection. Last checked {minutesOld} min ago.</p>}
      </div>

      {drive.stage === "not_ready" && <p className="text-sm">An officer approves every driver. This page changes by itself when they do.</p>}
      {drive.stage === "waiting" && (drive.on_duty ? (
        <div className="space-y-3">
          <p className="text-sm">Go to the pickup point. Your next riders show up here.</p>
          <Button size="lg" variant="secondary" className={big} loading={busy === "back"} onClick={() => send({ action: "back" })}>I&apos;m at the pickup point</Button>
          <Button size="lg" variant="ghost" className="w-full" loading={busy === "off"} onClick={() => send({ action: "off" })}>Take a break</Button>
        </div>
      ) : <Button size="lg" className={big} loading={busy === "on"} onClick={() => send({ action: "on" })}>Start driving</Button>)}

      {(drive.stage === "to_pickup" || drive.stage === "boarding") && (
        <div className="space-y-3">
          <p className="text-lg">{drive.pickup.address}</p>
          <ul className="m-0 list-none divide-y divide-border p-0">
            {drive.riders.map((rider) => (
              <li key={rider.id} className="flex min-h-14 flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-base font-medium">{rider.name} <span className="font-normal text-muted">{people(rider.group_size)}</span></span>
                {rider.status === "picked_up" && <span className="text-sm text-muted">In the car</span>}
                {rider.status === "arrived" && (
                  <span className="flex gap-2">
                    {rider.arrived_at && Date.now() - Date.parse(rider.arrived_at) >= waitMs && (
                      <Button variant="secondary" size="lg" loading={busy === `no_show ${rider.id}`} onClick={() => send({ action: "no_show", requestId: rider.id })}>Didn&apos;t come</Button>
                    )}
                    <Button size="lg" loading={busy === `picked_up ${rider.id}`} aria-label={`${rider.name} is in the car`} onClick={() => send({ action: "picked_up", requestId: rider.id })}>In the car</Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {drive.stage === "to_pickup"
            ? <><Button size="lg" className={big} loading={busy === "arrived"} onClick={() => send({ action: "arrived" })}>I&apos;m here</Button><Directions to={drive.pickup} /></>
            : <p className="text-sm text-muted">Wait {waitMinutes} {waitMinutes === 1 ? "minute" : "minutes"} for anyone who isn&apos;t out yet.</p>}
        </div>
      )}

      {drive.stage === "driving" && (
        <div className="space-y-3">
          <p className="text-lg font-medium">{drive.stop.address}</p>
          <p className="text-sm text-muted">{people(drive.stop.group_size)}{drive.stops_left > 1 ? `. ${drive.stops_left - 1} more ${drive.stops_left === 2 ? "stop" : "stops"} after this.` : ". Last stop."}</p>
          <Directions to={drive.stop} />
          <Button size="lg" className={big} loading={busy === `dropped_off ${drive.stop.id}`} onClick={() => send({ action: "dropped_off", requestId: drive.stop.id })}>{drive.stop.name} is home</Button>
        </div>
      )}
      {hidden && <p className="text-sm text-muted">Riders can&apos;t see where you are, because this phone isn&apos;t sharing its location. You can drive without it.</p>}
      {error}
      <RideHelp officerPhone={drive.officer_phone} />
      {drive.stage !== "not_ready" && <Button size="lg" variant="ghost" className="w-full" onClick={() => setTrouble(true)}>Problem</Button>}
      <Modal open={trouble} onClose={() => setTrouble(false)} title="What's wrong?">
        <div className="space-y-4">
          <p className="text-sm">In danger? Call 911 first.</p>
          <RideHelp officerPhone={drive.officer_phone} />
          <Button size="lg" variant="secondary" className="w-full" loading={busy === "problem"} onClick={async () => { if (await send({ action: "problem" })) setTrouble(false); }}>I can&apos;t keep driving</Button>
          <p className="text-sm text-muted">Anyone not in your car yet goes to the front of the line, and the officer sees it. If riders are with you, call the officer.</p>
        </div>
      </Modal>
    </div>
  );
}

function heading(drive: DriverView): string {
  switch (drive.stage) {
    case "not_ready": return "Waiting for an officer";
    case "waiting": return drive.on_duty ? "No riders yet" : "Ready when you are";
    case "to_pickup": return "Go to the pickup point";
    case "boarding": return "Who is in the car?";
    case "driving": return `Take ${drive.stop.name} home`;
  }
}

function SignUp({ known, busy, onSend }: { known: { name: string; phone: string }; busy: boolean; onSend: (offer: { firstName: string; phone: string; car: string; seats: number; confirmed: true }) => void }) {
  const [firstName, setFirstName] = useState(known.name);
  const [phone, setPhone] = useState(known.phone);
  const [car, setCar] = useState("");
  const [seats, setSeats] = useState("4");
  const [sure, setSure] = useState(false);
  const count = Number(seats);
  const ready = firstName.trim() && phone.trim() && car.trim() && Number.isInteger(count) && count >= 1 && count <= 12 && sure;
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) onSend({ firstName: firstName.trim(), phone: phone.trim(), car: car.trim(), seats: count, confirmed: true }); }}>
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Drive tonight</h1>
        <p className="mt-1 text-sm text-muted">Riders see your first name, car and phone while they ride with you.</p>
      </div>
      <Input label="First name" autoComplete="given-name" maxLength={80} value={firstName} onChange={(e) => setFirstName(e.target.value)} />
      <Input label="Phone" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <Input label="Car" placeholder="Blue Honda Civic" maxLength={120} value={car} onChange={(e) => setCar(e.target.value)} />
      <Input label="Seats for riders" type="number" inputMode="numeric" min={1} max={12} value={seats} onChange={(e) => setSeats(e.target.value)} />
      <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5" checked={sure} onChange={(e) => setSure(e.target.checked)} />I&apos;m sober, licensed and insured</label>
      <Button type="submit" size="lg" className={big} disabled={!ready} loading={busy}>Offer to drive</Button>
    </form>
  );
}
