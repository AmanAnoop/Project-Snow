"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { QRCodeSVG } from "qrcode.react";
import { Maximize2, Printer, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, PageHeader, Select } from "@/components/ui";
import { useOrg } from "@/hooks/use-org";
import { usePermissions } from "@/hooks/use-permissions";

interface JoinLink {
  id: string; token: string; label: string | null; expires_at: string; disabled_at: string | null;
  joined_count: number; requested_count: number;
}
interface JoinRequest { id: string; full_name: string; email: string; created_at: string }
interface Unclaimed { id: string; full_name: string; email: string }

const HOURS = [
  { value: "3", label: "3 hours" },
  { value: "6", label: "6 hours" },
  { value: "24", label: "1 day" },
  { value: "72", label: "3 days" },
];

/**
 * Join night: a full-screen QR code and a printable poster. People who scan it
 * sign in with Google and join as members; anyone not matched to the roster by
 * email waits here for an officer.
 */
export default function JoinNightPage() {
  const { orgId, orgName, loading: orgLoading } = useOrg();
  const permissions = usePermissions();
  const allowed = !permissions.loading && permissions.can("edit_roster");
  const [links, setLinks] = useState<JoinLink[]>([]);
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [unclaimed, setUnclaimed] = useState<Unclaimed[]>([]);
  const [matchFor, setMatchFor] = useState<Record<string, string>>({});
  const [hours, setHours] = useState("6");
  const [busy, setBusy] = useState<string | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [origin, setOrigin] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setOrigin(window.location.origin), []);

  const load = useCallback(async (oid: string) => {
    const res = await fetch(`/api/org/join-night?org_id=${encodeURIComponent(oid)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error ?? "Could not load join night."); return; }
    setError(null);
    setLinks(data.links ?? []);
    setRequests(data.requests ?? []);
    setUnclaimed(data.unclaimed ?? []);
  }, []);

  // Counts and requests refresh every 15 seconds while the screen is open.
  useEffect(() => {
    if (!orgId || !allowed) return;
    void load(orgId);
    const timer = setInterval(() => void load(orgId), 15000);
    return () => clearInterval(timer);
  }, [orgId, allowed, load]);

  const live = links.find((l) => !l.disabled_at && new Date(l.expires_at) > new Date()) ?? null;
  const url = live && origin ? `${origin}/onboarding/join-night/${live.token}` : "";

  async function start() {
    if (!orgId) return;
    setBusy("start");
    const res = await fetch("/api/org/join-night", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, hours: Number(hours) }),
    });
    setBusy(null);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(data.error ?? "Could not start join night."); return; }
    toast.success("Join night is open");
    void load(orgId);
  }

  async function turnOff(linkId: string) {
    if (!orgId) return;
    setBusy("off");
    const res = await fetch("/api/org/join-night", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ linkId }),
    });
    setBusy(null);
    if (!res.ok) { toast.error("Could not turn the code off. Try again."); return; }
    setFullScreen(false);
    toast.success("The code is off. Nobody else can join with it.");
    void load(orgId);
  }

  async function decide(req: JoinRequest, approve: boolean) {
    if (!orgId) return;
    setBusy(req.id);
    const res = await fetch("/api/org/join-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: req.id, approve, memberId: approve ? matchFor[req.id] || null : null }),
    });
    setBusy(null);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(data.error ?? "Could not save that."); void load(orgId); return; }
    toast.success(approve ? `${req.full_name || req.email} is in` : "Declined");
    void load(orgId);
  }

  if (orgLoading || permissions.loading) return null;
  if (!allowed) {
    return (
      <div className="ds-page-stack">
        <PageHeader title="Join night" />
        <Alert type="warning" title="Only officers who manage the roster can run join night" />
      </div>
    );
  }

  if (fullScreen && live && url) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-white p-6 text-center text-black print:static">
        <button aria-label="Close full screen" className="absolute right-4 top-4 rounded-full p-2 print:hidden" onClick={() => setFullScreen(false)}>
          <X size={24} />
        </button>
        <h1 className="text-3xl font-bold sm:text-5xl">Join {orgName}</h1>
        <QRCodeSVG value={url} size={Math.min(560, typeof window !== "undefined" ? Math.min(window.innerWidth, window.innerHeight) - 220 : 400)} level="M" includeMargin />
        <p className="text-lg sm:text-2xl">Scan with your phone camera, then sign in with Google.</p>
        <p className="text-sm text-gray-600">Open until {new Date(live.expires_at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })} · {live.joined_count} joined</p>
        <div className="flex gap-2 print:hidden">
          <Button variant="secondary" icon={<Printer size={14} />} onClick={() => window.print()}>Print poster</Button>
          <Button variant="secondary" loading={busy === "off"} onClick={() => turnOff(live.id)}>Turn off</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="ds-page-stack">
      <PageHeader title="Join night" description="Put a code on the screen. Members scan it, sign in with Google and join as members." />
      {error && <Alert type="error" title="Could not load join night" description={error} />}

      <Card>
        {live ? (
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
            {url && <QRCodeSVG value={url} size={180} level="M" includeMargin />}
            <div className="flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge label="Open" color="green" />
                <span className="text-sm text-muted-foreground">
                  until {new Date(live.expires_at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </span>
              </div>
              <p className="text-sm">{live.joined_count} joined · {live.requested_count} asked to be checked</p>
              <div className="flex flex-wrap gap-2">
                <Button icon={<Maximize2 size={14} />} onClick={() => setFullScreen(true)}>Show full screen</Button>
                <Button variant="secondary" icon={<Printer size={14} />} onClick={() => setFullScreen(true)}>Poster</Button>
                <Button variant="secondary" loading={busy === "off"} onClick={() => turnOff(live.id)}>Turn off</Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <Select label="Keep it open for" value={hours} onChange={(e) => setHours(e.target.value)} options={HOURS} />
            <Button loading={busy === "start"} onClick={start}>Open join night</Button>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Waiting for an officer" description="These people signed in but their email is not on the roster. Match them to a roster entry or add them as new." />
        {requests.length === 0 ? (
          <EmptyState title="Nobody is waiting" description="People matched by email join on their own." />
        ) : (
          <ul className="space-y-3">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-border p-3">
                <span className="min-w-0 text-sm">
                  <span className="block font-medium">{r.full_name || "No name yet"}</span>
                  <span className="break-all text-muted-foreground">{r.email}</span>
                </span>
                <span className="flex flex-wrap items-end gap-2">
                  <Select
                    label="Roster entry"
                    value={matchFor[r.id] ?? ""}
                    onChange={(e) => setMatchFor({ ...matchFor, [r.id]: e.target.value })}
                    options={[{ value: "", label: "Add as a new member" }, ...unclaimed.map((u) => ({ value: u.id, label: `${u.full_name} (${u.email})` }))]}
                  />
                  <Button size="sm" loading={busy === r.id} onClick={() => decide(r, true)}>Let them in</Button>
                  <Button size="sm" variant="secondary" disabled={busy === r.id} onClick={() => decide(r, false)}>Decline</Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
