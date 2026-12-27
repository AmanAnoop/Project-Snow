"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Input, LoadView } from "@/components/ui";
import { formatInZone } from "@/lib/datetime";

interface Invite { event: string; startsAt: string; timeZone: string | null; host: string | null }

/** A guest opens the link a member sent, types their name, and gets their pass. No account. */
export function GuestJoin({ token }: { token: string }) {
  const [invite, setInvite] = useState<Invite | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", phone: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The same for every try, so sending it again after a lost answer adds nobody twice.
  const id = useRef(crypto.randomUUID());

  const ask = useCallback(async (join?: object) => {
    const res = await fetch("/api/party/invite", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...(join ? { join } : {}) }), cache: "no-store" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    return res?.ok && body ? { body } : { error: typeof body?.error === "string" ? body.error : "That didn't go through. Check your connection and try again." };
  }, [token]);
  const load = useCallback(async () => {
    setFailed(null);
    const r = await ask();
    if (r.body) setInvite(r.body as Invite); else setFailed(r.error!);
  }, [ask]);
  useEffect(() => { void load(); }, [load]);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setProblem("Type your name."); return; }
    setProblem(null);
    setSaving(true);
    const r = await ask({ id: id.current, name: form.name.trim(), phone: form.phone.trim() });
    if (r.body?.pass) window.location.replace(r.body.pass);
    else { setProblem(r.error ?? "That didn't go through. Try again."); setSaving(false); }
  }

  if (!invite) return <LoadView loading={!failed} error={failed} onRetry={() => void load()}>{null}</LoadView>;
  return (
    <form noValidate onSubmit={(e) => void join(e)} className="flex flex-1 flex-col gap-5">
      <header>
        <p className="m-0 text-sm text-muted">{invite.host ? `${invite.host} invited you` : "You're invited"} · {formatInZone(invite.startsAt, "dateTime", invite.timeZone ?? undefined)}</p>
        <h1 className="m-0 mt-1 text-2xl font-semibold tracking-tight">{invite.event}</h1>
      </header>
      <Input label="Your name, as on your ID" autoComplete="name" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      <Input label="Phone (optional)" hint="Only the person who invited you and the officers who keep the list see it." type="tel" autoComplete="tel" maxLength={40} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
      {problem && <p role="alert" className="m-0 text-sm text-error">{problem}</p>}
      <Button type="submit" size="lg" loading={saving} className="mt-auto w-full">Get my pass</Button>
    </form>
  );
}
