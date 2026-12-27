"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import toast from "react-hot-toast";
import { DoorScanner } from "@/components/events/door-scanner";
import { Button, ErrorState, Input, Modal, NotSaved, SearchInput, Skeleton, useSaveQueue } from "@/components/ui";
import { askDoor, isTicketCode, type DoorAnswer } from "@/lib/event-door";
import { readPassCode } from "@/lib/party/code";
import { answerFor, fillOf, HOLDS, notDone, type DoorCounts, type DoorList, type DoorPerson, type DoorResult, type DoorStep } from "@/lib/party/door";
import { readySound, signal } from "@/lib/party/signal";

const COUNT_MS = 4_000;
const LIST_MS = 20_000;
const SHOWN = 40;
const STANDS: Record<DoorPerson["stands"], string> = { new: "", inside: "Inside", left: "Left", turned_away: "Turned away" };
const FILL = { open: "", nearly: "Nearly full", full: "Full" } as const;

/** A step without its key. */
type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type NewStep = Without<DoorStep, "clientKey">;
type Deciding = { step: Extract<NewStep, { action: "admit" | "pass" | "walk_in" }>; result: string; name: string; guestId?: string };

/** The party door on one phone: scan, or find by name. The count and every step come from the server. */
export function PartyDoor({ eventId, orgId, userId }: { eventId: string; orgId: string; userId: string }) {
  const url = `/api/party/events/${eventId}/door`;
  const [list, setList] = useState<DoorList | null>(null);
  const [counts, setCounts] = useState<DoorCounts | null>(null);
  const [stale, setStale] = useState(false);
  const [mode, setMode] = useState<"scan" | "names">("scan");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [last, setLast] = useState<{ logId: string; words: string; came: boolean; idChecked?: boolean } | null>(null);
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const [turning, setTurning] = useState<DoorPerson | null>(null);
  const held = useRef<Deciding | null>(null);
  const tapping = useRef(false);
  const newest = useRef(0);

  const read = useCallback(async (only?: "count") => {
    const mine = ++newest.current;
    const res = await fetch(only ? `${url}?only=count` : url, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    // A step's own answer, or a later question, is newer than this.
    if (mine !== newest.current) return;
    if (!body) { setStale(true); return; }
    setStale(false);
    if (only) setCounts(body as DoorCounts);
    else { setList(body as DoorList); setCounts((body as DoorList).counts); }
  }, [url]);
  useEffect(() => {
    void read();
    const seen = () => document.visibilityState === "visible";
    const count = setInterval(() => { if (seen()) void read("count"); }, COUNT_MS);
    const names = setInterval(() => { if (seen()) void read(); }, LIST_MS);
    const back = () => void read(), lost = () => setStale(true);
    window.addEventListener("online", back);
    window.addEventListener("offline", lost);
    return () => { clearInterval(count); clearInterval(names); window.removeEventListener("online", back); window.removeEventListener("offline", lost); };
  }, [read]);

  const send = useCallback(async (step: DoorStep) => {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 10_000);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(step), signal: stop.signal });
      const body = await res.json().catch(() => null);
      if (res.ok && typeof body?.result === "string") return { ok: true as const, data: body as DoorResult };
      if (!res.ok && res.status < 500 && res.status !== 408 && res.status !== 429) return { ok: false as const, status: res.status, error: typeof body?.error === "string" ? body.error : "That wasn't saved. Try again." };
      return { ok: false as const, status: 0, error: "No answer from the server." };
    } catch {
      return { ok: false as const, status: 0, error: "No answer from the server." };
    } finally {
      clearTimeout(timer);
    }
  }, [url]);

  /** Puts what the server said on this phone. */
  const took = useCallback((r: DoorResult, words?: string) => {
    newest.current += 1;
    setStale(false);
    setCounts({ inside: r.inside, capacity: r.capacity, members: r.members, guests: r.guests, recruits: r.recruits });
    const stands = { in: "inside", already: "inside", left: "left", turned_away: "turned_away" }[r.result] as DoorPerson["stands"] | undefined;
    if (stands && r.id) {
      setList((l) => l && { ...l, people: l.people.some((p) => p.id === r.id) ? l.people.map((p) => (p.id === r.id ? { ...p, stands } : p)) : [{ kind: r.kind ?? "guest", id: r.id!, name: r.name ?? "Guest", stands, with: null }, ...l.people] });
    } else if (r.result === "undone") void read();
    if (r.log_id && words) setLast({ logId: r.log_id, words, came: r.result === "in" });
  }, [read]);

  // A step that got no answer waits here, in sight, and isn't counted as inside.
  const queue = useSaveQueue<DoorStep>({
    storageKey: `party-door:${userId}:${orgId}:${eventId}`,
    send: async (item) => {
      const r = await send(item.payload);
      if (!r.ok) return r;
      took(r.data);
      const why = notDone(item.payload, r.data);
      return why ? { ok: false, status: 409, error: why } : { ok: true };
    },
  });

  const run = useCallback(async (step: NewStep, name: string): Promise<DoorAnswer> => {
    const full = { ...step, clientKey: crypto.randomUUID() } as DoorStep;
    const r = await send(full);
    if (!r.ok) {
      if (r.status !== 0) return { state: "refused", message: r.error };
      setStale(true);
      const what = step.action === "id_checked" ? "ID checked" : step.action === "undo" ? "Undo" : step.action === "leave" ? "Leaving" : step.action === "turn_away" ? "Turn away" : "Let in";
      queue.add(`${what}: ${name}`, full);
      return { state: "unknown" };
    }
    const who = r.data.name ?? name;
    took(r.data, { in: `${who} came in`, left: `${who} left`, turned_away: `${who} was turned away` }[r.data.result]);
    if (answerFor(r.data).state === "hold" && (step.action === "admit" || step.action === "pass" || step.action === "walk_in") && r.data.result !== "used") {
      held.current = { step, result: r.data.result, name: who, guestId: r.data.kind === "guest" ? r.data.id : undefined };
    } else held.current = null;
    return answerFor(r.data);
  }, [send, took, queue]);

  async function scan(code: string): Promise<DoorAnswer> {
    held.current = null;
    const token = readPassCode(code);
    if (token) return run({ action: "pass", token }, "A guest's pass");
    if (isTicketCode(code)) {
      const answer = await askDoor("/api/events/checkin/scan", { token: code, orgId, eventId });
      if (answer.state === "in" || answer.state === "already") void read();
      return answer;
    }
    return { state: "refused", message: "That isn't a pass or a ticket for this event. Find them by name." };
  }

  /** A tap in the list. One at a time, so a double tap can't answer twice. */
  async function tap(step: NewStep, name: string, key: string) {
    if (tapping.current) return;
    tapping.current = true;
    readySound();
    setBusy(key);
    const answer = await run(step, name);
    setBusy(null);
    tapping.current = false;
    if (answer.state === "in") { signal("in"); toast.success(`${name} is in`); }
    else if (answer.state === "already") { signal("hold"); toast(`${name} is already inside`); }
    else if (answer.state === "hold") { signal("hold"); if (held.current) setDeciding(held.current); else toast(`${answer.title}. ${answer.message}`); }
    else if (answer.state === "unknown") { signal("no"); toast.error(`Not saved yet: ${name}. It sends by itself.`); }
    else if (answer.state === "done" && step.action !== "id_checked") toast.success(step.action === "leave" ? `${name} left` : `${name} was turned away`);
    else if (answer.state === "refused") { signal("no"); toast.error(answer.message); }
    return answer;
  }

  async function undo() {
    if (!last || tapping.current) return;
    const step = { action: "undo" as const, logId: last.logId };
    const answer = await tap(step, last.words, "undo");
    if (answer?.state === "undone") { toast.success(`Undone: ${last.words}`); setLast(null); }
  }

  const people = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = list?.people ?? [];
    return q ? all.filter((p) => p.name.toLowerCase().includes(q) || p.with?.toLowerCase().includes(q)) : all.filter((p) => p.stands === "inside");
  }, [list, query]);
  const fill = counts ? fillOf(counts) : "open";

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-bg pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-foreground" onPointerDown={readySound}>
      <header className={`flex items-center gap-3 px-4 py-2 ${fill === "full" ? "bg-red-700 text-white" : fill === "nearly" ? "bg-yellow-400 text-black" : "border-b border-border"}`}>
        <div className="min-w-0 flex-1">
          <h1 className="m-0 truncate text-[13px] font-medium">{list?.event ?? "Door"}</h1>
          <p className="m-0 flex flex-wrap items-baseline gap-x-2" role="status">
            {counts ? <><span className="text-3xl font-semibold tabular-nums">{counts.inside}</span><span className="text-sm">inside{counts.capacity !== null ? ` of ${counts.capacity}` : ""}</span></> : <span className="text-sm">{stale ? "No count yet" : "Loading the count"}</span>}
            {FILL[fill] && <span className="text-sm font-semibold">{FILL[fill]}</span>}
          </p>
        </div>
        <Link href={`/events/${eventId}`} aria-label="Close the door screen" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-inherit"><X size={20} aria-hidden /></Link>
      </header>
      {stale && <p role="alert" className="m-0 bg-yellow-400 px-4 py-2 text-sm font-medium text-black">No connection. The count may be old. Nobody is in until you see it saved.</p>}
      <NotSaved queue={queue} className="mx-4 mt-2 max-h-48 overflow-y-auto" />
      {last && (
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-1 text-sm">
          <span className="min-w-0 flex-1 truncate">{last.words}</span>
          {last.came && (last.idChecked ? <span className="text-xs text-muted">ID checked</span> : <Button size="sm" variant="secondary" loading={busy === "id"} onClick={() => void tap({ action: "id_checked", logId: last.logId }, last.words, "id").then((a) => { if (a?.state === "done") setLast((l) => (l?.logId === last.logId ? { ...l, idChecked: true } : l)); })}>ID checked</Button>)}
          <Button size="sm" variant="ghost" loading={busy === "undo"} onClick={() => void undo()}>Undo</Button>
        </div>
      )}

      {mode === "scan" ? (
        <DoorScanner
          className="min-h-0 flex-1" onCode={scan} timeOf={() => ""} onUseList={() => setMode("names")}
          onAnswer={(a) => signal(a.state === "in" ? "in" : a.state === "already" || a.state === "hold" ? "hold" : "no")}
          onDecide={() => { if (held.current) setDeciding(held.current); }}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <SearchInput value={query} onChange={setQuery} placeholder="Find by name, or by who invited them" />
          {!list ? (stale ? <ErrorState title="The list didn't load" description="Check your connection." onRetry={() => void read()} /> : <Skeleton className="mt-3 h-40 w-full" />) : (
            <>
              {!query.trim() && <h2 className="m-0 mt-4 text-xs font-medium text-muted">Inside now</h2>}
              <ul className="m-0 mt-2 list-none divide-y divide-border p-0">
                {people.slice(0, SHOWN).map((p) => (
                  <li key={p.id} className="flex min-h-14 items-center gap-2 py-1.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{p.name}</span>
                      <span className="block truncate text-xs text-muted">{[p.kind === "member" ? "Member" : p.kind === "recruit" ? "Recruit" : p.with ? `Guest of ${p.with}` : "Guest", STANDS[p.stands]].filter(Boolean).join(" · ")}</span>
                    </span>
                    {p.stands === "inside" ? (
                      <Button variant="secondary" loading={busy === p.id} aria-label={`${p.name} is leaving`} onClick={() => void tap({ action: "leave", kind: p.kind, id: p.id }, p.name, p.id)}>Leaving</Button>
                    ) : (
                      <>
                        {p.stands !== "turned_away" && <Button variant="ghost" aria-label={`Turn ${p.name} away`} onClick={() => setTurning(p)}>No</Button>}
                        <Button loading={busy === p.id} aria-label={`Let ${p.name} in`} onClick={() => void tap({ action: "admit", kind: p.kind, id: p.id }, p.name, p.id)}>Let in</Button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {people.length > SHOWN && <p className="m-0 mt-2 text-xs text-muted">{people.length - SHOWN} more. Type more of the name.</p>}
              {people.length === 0 && <p className="m-0 mt-3 text-sm text-muted">{query.trim() ? "Nobody by that name is on the list." : "Nobody is inside yet."}</p>}
              {query.trim() && (
                <Button variant="secondary" className="mt-3 w-full" loading={busy === "walk-in"} onClick={() => void tap({ action: "walk_in", name: query.trim() }, query.trim(), "walk-in").then((a) => { if (a?.state === "in") setQuery(""); })}>
                  Add {query.trim()} as a walk-in
                </Button>
              )}
            </>
          )}
        </div>
      )}

      <nav aria-label="How to let people in" className="grid grid-cols-2 gap-2 border-t border-border p-3">
        <Button size="lg" variant={mode === "scan" ? "primary" : "secondary"} aria-pressed={mode === "scan"} onClick={() => setMode("scan")}>Scan</Button>
        <Button size="lg" variant={mode === "names" ? "primary" : "secondary"} aria-pressed={mode === "names"} onClick={() => setMode("names")}>By name</Button>
      </nav>

      {deciding && (
        <Decide
          key={`${deciding.name}-${deciding.result}`} what={deciding} keepsList={list?.keeps_list === true} notesUrl={`${url}/notes`} onClose={() => setDeciding(null)}
          onLetIn={async (reason) => { const a = await tap({ ...deciding.step, override: reason }, deciding.name, "decide"); if (a?.state !== "refused") setDeciding(null); }}
          onTurnAway={deciding.guestId && deciding.step.action !== "walk_in" ? async (reason) => { await tap({ action: "turn_away", kind: "guest", id: deciding.guestId!, reason }, deciding.name, "decide"); setDeciding(null); } : undefined}
        />
      )}
      {turning && <TurnAway name={turning.name} onClose={() => setTurning(null)} onSave={async (reason) => { await tap({ action: "turn_away", kind: turning.kind, id: turning.id, reason }, turning.name, turning.id); setTurning(null); }} />}
    </div>
  );
}

/** Someone waits. Whoever keeps the guest list says yes or no, with a reason. Anyone else is told who to ask. */
function Decide({ what, keepsList, notesUrl, onClose, onLetIn, onTurnAway }: { what: Deciding; keepsList: boolean; notesUrl: string; onClose: () => void; onLetIn: (reason: string) => Promise<void>; onTurnAway?: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState<Array<{ name: string; reason: string; onlyName: boolean }> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asks = what.result === "ask_officer" && keepsList && Boolean(what.guestId);
  useEffect(() => {
    if (!asks) return;
    let gone = false;
    void fetch(`${notesUrl}?guest_id=${what.guestId}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((b) => { if (!gone) setNotes(b?.notes ?? null); });
    return () => { gone = true; };
  }, [asks, notesUrl, what.guestId]);
  async function go(action: (reason: string) => Promise<void>) {
    if (!reason.trim()) { setProblem("Say why, in a few words."); return; }
    setProblem(null);
    setBusy(true);
    await action(reason.trim());
    setBusy(false);
  }
  const hold = HOLDS[what.result];
  return (
    <Modal open onClose={onClose} title={`${hold.title}: ${what.name}`} description={hold.message}
      footer={keepsList ? <>
        {onTurnAway && <Button variant="secondary" disabled={busy} onClick={() => void go(onTurnAway)}>Turn away</Button>}
        <Button loading={busy} onClick={() => void go(onLetIn)}>Let in</Button>
      </> : <Button onClick={onClose}>OK</Button>}>
      {keepsList ? (
        <div className="space-y-3">
          {asks && (notes === null ? <p className="m-0 text-sm text-muted">The note isn&apos;t here yet. You can still decide.</p> : notes.map((n, i) => (
            <div key={i} className="rounded-control border border-border p-3 text-sm">
              <p className="m-0 font-medium">{n.onlyName ? `Only the name is the same: ${n.name}` : `The email or phone is the same: ${n.name}`}</p>
              <p className="m-0 mt-1 text-muted">{n.reason}</p>
            </div>
          )))}
          <Input label="Why" hint="It is kept with the door log." maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          {problem && <p role="alert" className="m-0 text-sm text-error">{problem}</p>}
        </div>
      ) : <p className="m-0 text-sm">Ask someone who keeps the guest list to decide.</p>}
    </Modal>
  );
}

function TurnAway({ name, onClose, onSave }: { name: string; onClose: () => void; onSave: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={`Turn ${name} away?`} description="Every phone at the door sees it. You can undo it. They can still get a Safe Ride home."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => { if (!reason.trim()) { setProblem(true); return; } setBusy(true); void onSave(reason.trim()).finally(() => setBusy(false)); }}>Turn away</Button></>}>
      <Input label="Why" hint="It is kept with the door log." error={problem && !reason.trim() ? "Say why, in a few words." : undefined} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
    </Modal>
  );
}
