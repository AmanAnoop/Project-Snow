"use client";
import { formatDate } from "@/lib/utils";
import { useOrg } from "@/hooks/use-org";

import { useState, useEffect, useRef, useCallback } from "react";
import { useParams } from "next/navigation";
import {
  Check, Download, List, QrCode, Search, X,
} from "lucide-react";
import toast from "react-hot-toast";
import { createClient } from "@/lib/supabase/client";
import {
  Alert, Avatar, Button, Input, Skeleton,
} from "@/components/ui";
import { PartyDoor } from "@/components/party/party-door";
import { DoorScanner } from "@/components/events/door-scanner";
import { askDoor, isTicketCode, type DoorAnswer } from "@/lib/event-door";
import { walkInMatches } from "./walk-in-match";

/** How often the door screen refreshes, so several phones see the same numbers. */
const LIVE_REFRESH_MS = 5000;

interface Attendee {
  id: string;
  member_id: string | null;
  guest_name: string | null;
  status: string;
  checked_in: boolean;
  checked_in_at: string | null;
  member_profiles?: { full_name: string; profile_photo_url: string | null } | null;
}

interface RosterMember {
  id: string;
  full_name: string;
  profile_photo_url: string | null;
}

interface PnmInviteAttendee {
  id: string;
  pnm_id: string;
  rsvp_status: string;
  checked_in: boolean;
  checked_in_at: string | null;
  invite_token: string | null;
  pnm_leads?: { full_name: string } | null;
}

export default function CheckInPage() {
  const params = useParams();
  const eventId = params.id as string;
  return <DoorAccess key={eventId} eventId={eventId} />;
}

function DoorAccess({ eventId }: { eventId: string }) {
  const [supabase] = useState(createClient);
  const [access, setAccess] = useState<"checking" | "allowed" | "denied" | "failed">("checking");
  // Behind party_door: the full-screen door. A switch that can't be read shows the usual one, which works either way.
  const { orgId, userId, loading: orgLoading } = useOrg();
  const [party, setParty] = useState<boolean | null>(null);
  useEffect(() => {
    if (orgLoading) return;
    if (!orgId) { setParty(false); return; }
    let gone = false;
    void Promise.resolve(supabase.rpc("party_door_on", { p_org_id: orgId })).then(({ data }) => data === true, () => false).then((on) => { if (!gone) setParty(on); });
    return () => { gone = true; };
  }, [supabase, orgId, orgLoading]);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      setAccess("failed");
      controller.abort();
    }, 10000);

    async function checkAccess() {
      try {
        const { data, error } = await supabase.rpc("has_event_permission", {
          p_event_id: eventId,
          p_permission: "scan_tickets",
        }).abortSignal(controller.signal);
        if (!controller.signal.aborted) setAccess(error ? "failed" : data === true ? "allowed" : "denied");
      } catch {
        if (!controller.signal.aborted) setAccess("failed");
      } finally {
        clearTimeout(timeout);
      }
    }

    void checkAccess();
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt, eventId, supabase]);

  if (access === "allowed" && party !== null) return party && orgId && userId ? <PartyDoor eventId={eventId} orgId={orgId} userId={userId} /> : <DoorCheckIn eventId={eventId} />;

  return (
    <div className="mx-auto max-w-lg space-y-3">
      {(access === "checking" || access === "allowed") && <p role="status">Checking door access…</p>}
      {access === "denied" && (
        <Alert
          type="info"
          title="You aren't on the door for this event"
          description="Ask your president to add you under Event helpers on the event page."
        />
      )}
      {access === "failed" && (
        <>
          <Alert type="warning" title="Couldn't check door access" description="Check your connection and try again." />
          <Button className="min-h-11" onClick={() => {
            setAccess("checking");
            setAttempt((previous) => previous + 1);
          }}>
            Retry
          </Button>
        </>
      )}
    </div>
  );
}

function DoorCheckIn({ eventId }: { eventId: string }) {
  const supabase = createClient();
  const { orgTimeZone } = useOrg();
  const [event, setEvent] = useState<Record<string, unknown> | null>(null);
  const [orgId, setOrgId] = useState<string | null>(null);
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [pnmInvites, setPnmInvites] = useState<PnmInviteAttendee[]>([]);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"list" | "qr">("qr");
  const [stale, setStale] = useState(false);

  const loadData = useCallback(async () => {
    const eventRes = await supabase.from("events").select("id, title, starts_at, type, org_id").eq("id", eventId).single();
    // Without a connection, keep the last list and say it may be old, instead
    // of showing an empty door.
    if (eventRes.error) {
      setStale(true);
      setLoading(false);
      return;
    }
    const org = eventRes.data ? String((eventRes.data as Record<string, unknown>).org_id ?? "") : "";

    const [rosterRes, rsvpRes, pnmRes] = await Promise.all([
      // The whole active roster, so a member who never RSVP'd can still be checked in at the door.
      org
        ? supabase
            .from("member_profiles")
            .select("id, full_name, profile_photo_url")
            .eq("org_id", org)
            .in("membership_status", ["active", "new_member"])
            .order("full_name")
        : Promise.resolve({ data: [] }),
      supabase.from("event_rsvps").select("id, member_id, guest_name, status, checked_in, checked_in_at, member_profiles(full_name, profile_photo_url)").eq("event_id", eventId).order("checked_in", { ascending: true }),
      org
        ? supabase
            .from("event_pnm_invites")
            .select("id, pnm_id, rsvp_status, checked_in, checked_in_at, invite_token, pnm_leads(full_name)")
            .eq("event_id", eventId)
            .eq("org_id", org)
        : Promise.resolve({ data: [] }),
    ]);

    if ([rosterRes, rsvpRes, pnmRes].some((r) => "error" in r && r.error)) {
      setStale(true);
      setLoading(false);
      return;
    }
    setStale(false);
    if (eventRes.data) {
      const ev = eventRes.data as Record<string, unknown>;
      setEvent(ev);
      setOrgId(String(ev.org_id ?? ""));
    }
    setAttendees((rsvpRes.data ?? []) as unknown as Attendee[]);
    setRoster((rosterRes.data ?? []) as RosterMember[]);
    setPnmInvites((pnmRes.data ?? []) as unknown as PnmInviteAttendee[]);
    setLoading(false);
  }, [supabase, eventId]);

  useEffect(() => { loadData(); }, [loadData]);

  // Say so the moment the phone loses its connection; the refresh above is
  // slower to notice.
  useEffect(() => {
    const lost = () => setStale(true);
    const back = () => void loadData();
    window.addEventListener("offline", lost);
    window.addEventListener("online", back);
    return () => {
      window.removeEventListener("offline", lost);
      window.removeEventListener("online", back);
    };
  }, [loadData]);

  // Live door count: every phone at the door refreshes on its own, so two
  // officers see the same numbers without reloading.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void loadData();
    }, LIVE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [loadData]);

  const [pending, setPending] = useState<Set<string>>(new Set());
  const inFlight = useRef<Set<string>>(new Set());
  const [walkInChoice, setWalkInChoice] = useState<{ name: string; matches: PnmInviteAttendee[] } | null>(null);

  function timeOf(iso: string | null | undefined): string {
    return iso ? formatDate(iso, "h:mm a", orgTimeZone) : "";
  }

  /** Sends one door action to the server. Never reports success on its own. */
  async function door(body: Record<string, unknown>, busyKey: string, failure: string): Promise<DoorAnswer | null> {
    // A ref, not state: a quick double tap must not send the same request twice.
    if (inFlight.current.has(busyKey)) return null;
    inFlight.current.add(busyKey);
    setPending((prev) => new Set(prev).add(busyKey));
    const answer = await askDoor(`/api/events/${eventId}/checkin`, body, failure);
    if (answer.state === "unknown") setStale(true);
    inFlight.current.delete(busyKey);
    setPending((prev) => {
      const next = new Set(prev);
      next.delete(busyKey);
      return next;
    });
    return answer;
  }

  /** Says why a tap didn't work. True when it did. */
  function worked(answer: DoorAnswer | null, unknown = "Not saved yet. Check your connection, then try again."): answer is DoorAnswer {
    if (!answer) return false;
    if (answer.state === "refused") toast.error(answer.message);
    if (answer.state === "unknown") toast.error(unknown);
    return answer.state !== "refused" && answer.state !== "unknown";
  }

  /** Tells the officer what happened: checked in now, or already in earlier. */
  function announce(answer: DoorAnswer, fallbackName: string) {
    if (answer.state !== "in" && answer.state !== "already") return;
    const name = answer.name || fallbackName;
    if (answer.state === "already") {
      toast(`${name} was already checked in at ${timeOf(answer.at)}`, { icon: "ℹ️" });
    } else if (answer.points) {
      toast.success(`${name} checked in, +${answer.points} points`);
    } else {
      toast.success(`${name} checked in`);
    }
  }

  async function checkIn(rsvpId: string, method: "manual" | "qr" = "manual") {
    const attendee = attendees.find((a) => a.id === rsvpId);
    const answer = await door({ action: "check_in", kind: "rsvp", id: rsvpId, method }, `rsvp:${rsvpId}`, "The check-in didn't save.");
    if (answer?.state === "in" || answer?.state === "already") {
      const at = answer.at ?? new Date().toISOString();
      setAttendees((prev) => prev.map((a) => a.id === rsvpId ? { ...a, checked_in: true, checked_in_at: at } : a));
    }
    if (method === "manual" && worked(answer)) announce(answer, attendee?.member_profiles?.full_name ?? attendee?.guest_name ?? "They");
    return answer;
  }

  /** Check in a member who has no RSVP for this event. */
  async function checkInMember(member: RosterMember) {
    const answer = await door({ action: "check_in", kind: "member", id: member.id }, `member:${member.id}`, `${member.full_name}'s check-in didn't save.`);
    if (!worked(answer)) return;
    announce(answer, member.full_name);
    await loadData();
  }

  async function undoCheckIn(rsvpId: string) {
    const answer = await door({ action: "undo", kind: "rsvp", id: rsvpId }, `rsvp:${rsvpId}`, "Couldn't undo the check-in.");
    if (!worked(answer) || answer.state !== "undone") return;
    setAttendees((prev) => prev.map((a) => a.id === rsvpId ? { ...a, checked_in: false, checked_in_at: null } : a));
    toast.success(answer.changed ? "Check-in undone" : "They weren't checked in");
  }

  async function checkInPnm(inviteId: string, method: "manual" | "qr" = "manual") {
    const invite = pnmInvites.find((p) => p.id === inviteId);
    const answer = await door({ action: "check_in", kind: "pnm", id: inviteId, method }, `pnm:${inviteId}`, "The recruit's check-in didn't save.");
    if (answer?.state === "in" || answer?.state === "already") {
      const at = answer.at ?? new Date().toISOString();
      setPnmInvites((prev) => prev.map((p) => p.id === inviteId ? { ...p, checked_in: true, checked_in_at: at, rsvp_status: p.rsvp_status === "pending" ? "going" : p.rsvp_status } : p));
    }
    if (method === "manual" && worked(answer)) announce(answer, invite?.pnm_leads?.full_name ?? "The recruit");
    return answer;
  }

  async function undoPnmCheckIn(inviteId: string) {
    const answer = await door({ action: "undo", kind: "pnm", id: inviteId }, `pnm:${inviteId}`, "Couldn't undo the recruit's check-in.");
    if (!worked(answer) || answer.state !== "undone") return;
    setPnmInvites((prev) => prev.map((p) => p.id === inviteId ? { ...p, checked_in: false, checked_in_at: null } : p));
    toast.success(answer.changed ? "Check-in undone" : "They weren't checked in");
  }

  /**
   * A walk-in. When the name could be an invited recruit, show the possible
   * matches and let the officer choose; never check someone in by first name.
   */
  function addWalkIn(name: string) {
    const typed = name.trim();
    if (!typed) return;
    const matches = walkInMatches(
      typed,
      pnmInvites.map((p) => ({ ...p, name: p.pnm_leads?.full_name ?? null })),
    );
    if (matches.length > 0) {
      setWalkInChoice({ name: typed, matches });
      return;
    }
    void addGuest(typed);
  }

  async function addGuest(name: string) {
    setWalkInChoice(null);
    const answer = await door({ action: "walk_in", name }, `walkin:${name.toLowerCase()}`, `Couldn't add ${name}.`);
    // The guest may have been saved even though no answer came back, and
    // adding them twice would count them twice.
    if (!worked(answer, `We couldn't confirm ${name} was saved. Look for them in the list before adding them again.`)) return;
    if (answer.state !== "in") return;
    if (answer.row) setAttendees((prev) => [answer.row as Attendee, ...prev]);
    // Keep the name in the box until it is saved.
    setWalkInName("");
    toast.success(`${name} checked in as a walk-in`);
  }

  async function chooseWalkInMatch(inviteId: string) {
    setWalkInChoice(null);
    const answer = await checkInPnm(inviteId);
    if (answer?.state === "in" || answer?.state === "already") setWalkInName("");
  }

  /** One scanned code: a member's ticket, or a code on this event's list. */
  async function scanCode(code: string): Promise<DoorAnswer> {
    if (isTicketCode(code)) {
      if (!orgId) return { state: "unknown" };
      const answer = await askDoor("/api/events/checkin/scan", { token: code, orgId, eventId });
      if (answer.state === "in") void loadData();
      if (answer.state === "unknown") setStale(true);
      return answer;
    }
    const match = attendees.find((a) => a.id === code || a.member_id === code);
    const invite = match ? null : pnmInvites.find((p) => p.invite_token === code || p.id === code);
    const answer = match ? await checkIn(match.id, "qr") : invite ? await checkInPnm(invite.id, "qr") : null;
    return answer ?? { state: "refused", message: "That code isn't on this event's list. Check them in by name." };
  }

  const checked = attendees.filter((a) => a.checked_in).length + pnmInvites.filter((p) => p.checked_in).length;
  const total = attendees.filter((a) => a.status === "going").length + pnmInvites.filter((p) => p.rsvp_status === "going" || p.rsvp_status === "pending").length;

  const filtered = attendees.filter((a) => {
    if (!query) return true;
    const name = (a.member_profiles?.full_name ?? a.guest_name ?? "").toLowerCase();
    return name.includes(query.toLowerCase());
  });

  const [walkInName, setWalkInName] = useState("");

  const rsvpMemberIds = new Set(attendees.map((a) => a.member_id).filter(Boolean));
  const withoutRsvp = roster.filter(
    (m) => !rsvpMemberIds.has(m.id) && (!query || m.full_name.toLowerCase().includes(query.toLowerCase())),
  );

  return (
    <div className="space-y-4 max-w-lg mx-auto">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 mb-1 text-xs text-muted">Check-in</p>
          <h1 className="m-0 text-xl font-semibold tracking-tight text-foreground">{String(event?.title ?? "\u00a0")}</h1>
        </div>
        <a href={`/api/events/${eventId}/attendance-export`}>
          <Button variant="secondary" size="sm" icon={<Download size={14} />}>
            Export
          </Button>
        </a>
      </div>

      <dl className="m-0 grid grid-cols-3 divide-x divide-border border-b border-border pb-4">
        {[
          { label: "Checked in", value: String(checked) },
          { label: "Said going", value: String(total) },
          { label: "Turnout", value: total > 0 ? `${Math.round((checked / total) * 100)}%` : "—" },
        ].map((stat, index) => (
          <div key={stat.label} className={`min-w-0 ${index > 0 ? "pl-4" : "pr-4"}`}>
            <dt className="truncate text-xs font-medium text-muted">{stat.label}</dt>
            <dd className="m-0 mt-1 text-[26px] font-semibold leading-8 tracking-tight tabular-nums text-foreground">{stat.value}</dd>
          </div>
        ))}
      </dl>

      {/* Progress bar */}
      {total > 0 && (
        <div>
          <div className="h-1 overflow-hidden rounded-full bg-bg-subtle">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-slow ease-out-soft"
              style={{ width: `${Math.min(100, Math.round((checked / total) * 100))}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground mt-1">{checked} of {total} checked in</p>
        </div>
      )}

      {stale && (
        <Alert
          type="warning"
          title="No connection"
          description="This list may be out of date. Nobody is checked in until you see it saved."
        />
      )}

      {/* Mode toggle */}
      <div role="group" aria-label="How to check people in" className="grid grid-cols-2 gap-1 rounded-control bg-bg-subtle p-1">
        {([
          { id: "qr", label: "Scan tickets", Icon: QrCode },
          { id: "list", label: "By name", Icon: List },
        ] as const).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            onClick={() => setMode(id)}
            className={`flex min-h-11 items-center justify-center gap-2 rounded-sm border-0 text-sm font-medium transition-colors duration-fast ${
              mode === id ? "bg-bg-raised text-foreground shadow-sm" : "bg-transparent text-muted hover:text-foreground"
            }`}
          >
            <Icon size={15} aria-hidden />
            {label}
          </button>
        ))}
      </div>

      {mode === "qr" && (
        <DoorScanner onCode={scanCode} timeOf={timeOf} onUseList={() => setMode("list")} />
      )}

      {mode === "list" && (
        <>
          {/* Search */}
          <Input
            icon={<Search size={15} />}
            placeholder="Search members and guests"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          {/* Walk-in */}
          <div>
            <p className="m-0 mb-1.5 text-xs font-medium text-muted">Add a walk-in</p>
            <div className="flex items-center gap-2">
              <Input
                placeholder="Guest name"
                value={walkInName}
                onChange={(e) => setWalkInName(e.target.value)}
                className="flex-1"
              />
              <Button
                size="sm"
                icon={<Check size={14} />}
                onClick={() => addWalkIn(walkInName)}
                loading={pending.has(`walkin:${walkInName.trim().toLowerCase()}`)}
                disabled={!walkInName.trim()}
              >
                Check in
              </Button>
            </div>
            {walkInChoice && (
              <div role="group" aria-label="Possible matches" className="mt-2 rounded-md border border-border p-3">
                <p className="m-0 mb-2 text-sm text-foreground">
                  Is &ldquo;{walkInChoice.name}&rdquo; one of these invited recruits?
                </p>
                {walkInChoice.matches.map((m) => (
                  <div key={m.id} className="flex min-h-11 items-center justify-between gap-3 border-b border-border py-1.5 last:border-b-0">
                    <p className="m-0 min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                      {m.pnm_leads?.full_name}
                      {m.checked_in && <span className="ml-2 text-xs font-normal text-muted">In at {timeOf(m.checked_in_at)}</span>}
                    </p>
                    <Button size="sm" variant="secondary" disabled={m.checked_in || pending.has(`pnm:${m.id}`)} onClick={() => chooseWalkInMatch(m.id)}>
                      This person
                    </Button>
                  </div>
                ))}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => addGuest(walkInChoice.name)}>
                    None of these, add as a guest
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setWalkInChoice(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Attendee list */}
          <div>
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex min-h-14 items-center gap-3 border-b border-border py-2"><Skeleton className="h-7 w-7 rounded-full" /><Skeleton className="h-3.5 flex-1" style={{ maxWidth: 180 }} /></div>
              ))
            ) : (
              <>
                {/* Not checked in */}
                {filtered.filter((a) => !a.checked_in).map((a) => (
                  <div key={a.id} className="flex min-h-14 items-center gap-3 border-b border-border py-2">
                    <Avatar name={a.member_profiles?.full_name ?? a.guest_name ?? "?"} src={a.member_profiles?.profile_photo_url} size="sm" />
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-sm text-foreground">{a.member_profiles?.full_name ?? a.guest_name ?? "Unknown"}</p>
                      <p className="text-xs text-muted-foreground">{a.guest_name ? "Walk-in" : (a.status === "going" ? "Said going" : a.status === "maybe" ? "Said maybe" : a.status === "not_going" ? "Said can't go" : "No RSVP")}</p>
                    </div>
                    <Button size="sm" icon={<Check size={14} />} disabled={pending.has(`rsvp:${a.id}`)} onClick={() => checkIn(a.id)}>
                      Check in
                    </Button>
                  </div>
                ))}

                {/* Checked in */}
                {filtered.filter((a) => a.checked_in).map((a) => (
                  <div key={a.id} className="flex min-h-14 items-center gap-3 border-b border-border py-2">
                    <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-[var(--color-text-on-brand)]">
                      <Check size={14} />
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-sm text-foreground">{a.member_profiles?.full_name ?? a.guest_name ?? "Unknown"}</p>
                      <p className="text-xs text-muted">Checked in {a.checked_in_at ? formatDate(a.checked_in_at, "h:mm a", orgTimeZone) : ""}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => undoCheckIn(a.id)}
                      aria-label={`Undo check-in for ${a.member_profiles?.full_name ?? a.guest_name ?? "attendee"}`}
                      className="flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                    >
                      <X size={16} aria-hidden />
                    </button>
                  </div>
                ))}

                {withoutRsvp.length > 0 && (
                  <p className="m-0 border-b border-border pb-2 pt-6 text-xs font-medium text-muted">
                    Members who did not RSVP <span className="ml-1 font-mono text-[11px] text-tertiary">{withoutRsvp.length}</span>
                  </p>
                )}
                {withoutRsvp.map((m) => (
                  <div key={m.id} className="flex min-h-14 items-center gap-3 border-b border-border py-2">
                    <Avatar name={m.full_name} src={m.profile_photo_url} size="sm" />
                    <p className="m-0 min-w-0 flex-1 truncate text-sm font-medium text-foreground">{m.full_name}</p>
                    <Button size="sm" variant="secondary" icon={<Check size={14} />} disabled={pending.has(`member:${m.id}`)} onClick={() => checkInMember(m)}>
                      Check in
                    </Button>
                  </div>
                ))}

                {pnmInvites.length > 0 && (
                  <p className="m-0 border-b border-border pb-2 pt-6 text-xs font-medium text-muted">Recruits invited</p>
                )}
                {pnmInvites.filter((p) => !p.checked_in && (!query || (p.pnm_leads?.full_name ?? "").toLowerCase().includes(query.toLowerCase()))).map((p) => (
                  <div key={p.id} className="flex min-h-14 items-center gap-3 border-b border-border py-2">
                    <Avatar name={p.pnm_leads?.full_name ?? "Recruit"} size="sm" />
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-sm text-foreground">{p.pnm_leads?.full_name ?? "Recruit"}</p>
                      <p className="text-xs text-muted">Recruit</p>
                    </div>
                    <Button size="sm" icon={<Check size={14} />} disabled={pending.has(`pnm:${p.id}`)} onClick={() => checkInPnm(p.id)}>
                      Check in
                    </Button>
                  </div>
                ))}
                {pnmInvites.filter((p) => p.checked_in && (!query || (p.pnm_leads?.full_name ?? "").toLowerCase().includes(query.toLowerCase()))).map((p) => (
                  <div key={p.id} className="flex min-h-14 items-center gap-3 border-b border-border py-2">
                    <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-[var(--color-text-on-brand)]">
                      <Check size={14} />
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-sm text-foreground">{p.pnm_leads?.full_name ?? "Recruit"}</p>
                      <p className="text-xs text-muted">Recruit, checked in {p.checked_in_at ? formatDate(p.checked_in_at, "h:mm a", orgTimeZone) : ""}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => undoPnmCheckIn(p.id)}
                      aria-label={`Undo check-in for ${p.pnm_leads?.full_name ?? "Recruit"}`}
                      className="flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                    >
                      <X size={16} aria-hidden />
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
