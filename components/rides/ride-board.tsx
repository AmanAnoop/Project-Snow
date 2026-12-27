"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ActionMenu, Button, Input, LoadView, Modal, PageHeader, Section } from "@/components/ui";
import { CarPicture, lastSeen } from "@/components/rides/car-map";
import { PickupForm } from "@/components/rides/pickup-form";
import { RideLinks, type RideLink } from "@/components/rides/ride-links";
import { readRideSettings } from "@/lib/rides/settings";
import { mutate } from "@/lib/client/mutate";

interface BoardRequest { id: string; name: string | null; group_size: number; status: string; requested_at: string; times_passed: number; front: boolean; front_reason: string | null; driver_id: string | null; for_someone_else: boolean }
interface BoardDriver { id: string; name: string; phone: string | null; car: string; seats: number; confirmed: boolean; approved: boolean; on_duty: boolean; ended: boolean; outside: boolean; from: string | null }
export interface Board {
  open: boolean; last_call_at: string | null; ends_at: string; pickup_address: string; pickup_lat: number; pickup_lng: number; officer_phone: string | null; code: string | null; home: number;
  settings?: unknown; places: Array<{ id: string; seen_at: string }>; requests: BoardRequest[]; drivers: BoardDriver[]; links: RideLink[]; on_shift: string[]; problems: string[];
}

const minutes = (since: string) => Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60_000));
const IN_CAR: Record<string, string> = { assigned: "Car on the way", arrived: "Car is here", picked_up: "In the car" };

/** The night for whoever runs it: who needs a yes, who is waiting, and which car has whom. */
export function RideBoard({ eventId }: { eventId: string }) {
  const [board, setBoard] = useState<Board | null | undefined>(undefined);
  const [failed, setFailed] = useState<string | null>(null);
  const [front, setFront] = useState<BoardRequest | null>(null);
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [calling, setCalling] = useState(false);
  const sending = useRef(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/rides/events/${eventId}`, { cache: "no-store" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (res?.ok) { setBoard(body.rides); setFailed(null); }
    else setFailed(typeof body?.error === "string" ? body.error : "No connection. This may be out of date.");
  }, [eventId]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") void load(); }, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  async function act(where: "drivers" | "requests", id: string, action: string, extra: object = {}) {
    if (sending.current) return false;
    sending.current = true;
    setBusy(`${action} ${id}`);
    const r = await mutate(`/api/rides/events/${eventId}/${where}`, { body: { [where === "drivers" ? "driverId" : "requestId"]: id, action, ...extra } }, { failure: "That didn't go through. Try again." });
    await load();
    sending.current = false;
    setBusy(null);
    return r.ok;
  }

  async function callLast(on: boolean) {
    setCalling(true);
    await mutate(`/api/rides/events/${eventId}`, { method: "PATCH", body: { lastCall: on } }, { success: on ? "Last call is on" : "Last call taken back", failure: "That didn't go through. Try again." });
    await load();
    setCalling(false);
  }

  if (board === undefined) return <LoadView loading={!failed} error={failed} onRetry={load}>{null}</LoadView>;
  if (board === null) return <><PageHeader title="Safe rides" description="Free, sober rides home for anyone at this event." /><PickupForm eventId={eventId} onSaved={load} /></>;

  const asking = board.drivers.filter((d) => d.confirmed && !d.approved && !d.ended);
  const cars = board.drivers.filter((d) => d.approved && !d.ended);
  const waiting = board.requests.filter((r) => r.status === "waiting");
  const missed = board.requests.filter((r) => r.status === "no_show");
  const longest = waiting.length ? Math.max(...waiting.map((r) => minutes(r.requested_at))) : 0;
  const lastCall = board.last_call_at !== null || Date.now() >= Date.parse(board.ends_at) - 30 * 60_000;
  const who = (r: BoardRequest) => `${r.name}${r.group_size > 1 ? ` and ${r.group_size - 1} more` : ""}`;
  return (
    <div className="space-y-6">
      <PageHeader title="Safe rides" description={board.pickup_address} action={<Link className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4" href={`/rides/${eventId}/drive`}>Drive tonight</Link>} />
      {failed && <p role="alert" className="text-sm font-medium text-error">{failed}</p>}
      <p className="text-sm" role="status">
        <span className="font-semibold">{waiting.reduce((n, r) => n + r.group_size, 0)}</span> waiting, <span className="font-semibold">{cars.filter((d) => d.on_duty).length}</span> {cars.filter((d) => d.on_duty).length === 1 ? "car" : "cars"} driving, <span className="font-semibold">{board.home}</span> home
      </p>
      {waiting.length > 0 && !cars.some((d) => d.on_duty) && <p role="alert" className="text-sm font-medium text-error">People are waiting and no car is driving. Ask a driver to tap Start driving.</p>}
      {longest >= readRideSettings(board.settings).longWaitMinutes && cars.some((d) => d.on_duty) && <p role="alert" className="text-sm font-medium text-error">Someone has waited {longest} minutes. Ask for one more driver.</p>}

      {lastCall && <p className="text-sm">Last call. The farthest homes go first, and cars keep going until everyone who asked is home.</p>}

      {asking.length > 0 && (
        <Section title="Wants to drive">
          <ul className="m-0 list-none divide-y divide-border p-0">
            {asking.map((d) => (
              <li key={d.id} className="flex min-h-14 flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span><span className="font-medium">{d.name}</span> <span className="text-muted">{d.car}, {d.seats} seats{d.outside ? `, from ${d.from ?? "outside the chapter"}` : ""}</span></span>
                <span className="flex gap-2"><Button className="min-h-11" variant="ghost" onClick={() => act("drivers", d.id, "end")}>No</Button><Button className="min-h-11" loading={busy === `approve ${d.id}`} onClick={() => act("drivers", d.id, "approve")}>Approve {d.name}</Button></span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="In line">
        {waiting.length + missed.length === 0 && <p className="text-sm text-muted">Nobody is waiting.</p>}
        <ul className="m-0 list-none divide-y divide-border p-0">
          {[...waiting, ...missed].map((r) => (
            <li key={r.id} className="flex min-h-14 items-center justify-between gap-2 py-2 text-sm">
              <span><span className="font-medium">{who(r)}</span> <span className="text-muted">{r.status === "no_show" ? "missed their car" : `${minutes(r.requested_at)} min`}{r.front && r.front_reason ? `, first: ${r.front_reason}` : ""}</span></span>
              <ActionMenu label="More" variant="secondary" className="min-h-11" items={[
                ...(r.status === "waiting" ? [{ label: "Move to the front", onClick: () => { setReason(""); setFront(r); } }] : []),
                { label: "Take off the line", onClick: () => { void act("requests", r.id, "cancel"); } },
              ]} />
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Cars">
        {cars.length === 0 && <p className="text-sm text-muted">No drivers yet. Plan one car for every 8 people who will want a ride. Members open Safe rides and tap Drive.</p>}
        {board.places.length > 0 && <CarPicture path={`events/${eventId}/cars`} body={{}} changed={board.places.map((p) => p.seen_at).join()} alt="Map with every car, by letter" />}
        {board.on_shift.length > 0 && <p className="text-sm">Signed up to drive, no car yet: {board.on_shift.join(", ")}</p>}
        <ul className="m-0 list-none divide-y divide-border p-0">
          {cars.map((d) => {
            const riders = board.requests.filter((r) => r.driver_id === d.id && r.status in IN_CAR);
            const spot = board.places.findIndex((p) => p.id === d.id);
            const stuck = board.problems.includes(d.id);
            return (
              <li key={d.id} className="space-y-1 py-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span><span className="font-medium">{d.name}</span> <span className="text-muted">{d.car}, {d.seats} seats, {stuck ? "has a problem" : riders.length ? IN_CAR[riders[0].status].toLowerCase() : d.on_duty ? "free" : "on a break"}{spot >= 0 && `. On the map: ${String.fromCharCode(65 + spot)}, last seen ${lastSeen(board.places[spot].seen_at)}`}</span></span>
                  <span className="flex items-center gap-1">
                    {d.phone && <a className="inline-flex min-h-11 items-center px-2 font-medium underline underline-offset-4" href={`tel:${d.phone}`}>Call</a>}
                    <ActionMenu label="More" variant="secondary" className="min-h-11" items={[{ label: "Stop this driver", onClick: () => { void act("drivers", d.id, "end"); } }]} />
                  </span>
                </div>
                {stuck && <p className="font-medium text-error">{d.name} can&apos;t keep driving. Call them.</p>}
                {riders.map((r) => (
                  <div key={r.id} className="flex min-h-11 items-center justify-between gap-2 pl-3 text-muted">
                    <span>{who(r)}</span>
                    {r.status === "picked_up" ? <Button className="min-h-11" variant="ghost" onClick={() => act("requests", r.id, "home")}>{r.name} got home</Button> : null}
                  </div>
                ))}
              </li>
            );
          })}
        </ul>
      </Section>

      <RideLinks eventId={eventId} code={board.code} links={board.links} onChange={load} />
      <div className="flex flex-wrap gap-2">
        {(board.last_call_at !== null || !lastCall) && <Button variant="secondary" loading={calling} onClick={() => callLast(!lastCall)}>{lastCall ? "Take back last call" : "Last call"}</Button>}
        <Button variant="secondary" onClick={() => setEditing(true)}>Change the pickup point</Button>
        <a className="inline-flex min-h-11 items-center px-2 text-sm font-medium underline underline-offset-4" href={`/ride#event=${eventId}`}>Ask for someone</a>
        <Link className="inline-flex min-h-11 items-center px-2 text-sm font-medium underline underline-offset-4" href="/rides/settings">Ride settings</Link>
      </div>

      <Modal open={editing} onClose={() => setEditing(false)} title="Pickup point">
        <PickupForm eventId={eventId} now={{ address: board.pickup_address, point: { lat: board.pickup_lat, lng: board.pickup_lng }, officerPhone: board.officer_phone }} onSaved={() => { setEditing(false); void load(); }} />
      </Modal>
      <Modal open={front !== null} onClose={() => setFront(null)} title={`Move ${front?.name ?? ""} to the front?`}
        footer={<Button disabled={!reason.trim()} loading={busy !== null} onClick={async () => { if (front && await act("requests", front.id, "front", { reason: reason.trim() })) setFront(null); }}>Move to the front</Button>}>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">{["Feels unsafe", "Feels sick", "Alone"].map((r) => <Button key={r} className="min-h-11" variant="secondary" onClick={() => setReason(r)}>{r}</Button>)}</div>
          <Input label="Why" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} hint="Kept with your name. Riders don't see it." />
        </div>
      </Modal>
    </div>
  );
}
