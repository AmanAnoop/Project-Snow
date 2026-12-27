"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Select, Textarea } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { APPEAL_DECISIONS, appealDecisionLabel } from "@/lib/standards-appeals";
import { formatDate } from "@/lib/utils";

interface Appeal { id: string; body: string; answer_by: string; decision: string | null; answer: string | null; reviewer_name: string | null }

/** The appeal on a case: file one for a member who asked in person, or answer it. */
export function CaseAppeal({ orgId, caseId, status, onChange }: { orgId: string; caseId: string; status: string; onChange: () => void }) {
  const [appeal, setAppeal] = useState<Appeal | null>(null);
  const [canReview, setCanReview] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [text, setText] = useState("");
  const [decision, setDecision] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/standards/appeals?org_id=${encodeURIComponent(orgId)}&case_id=${encodeURIComponent(caseId)}`).catch(() => null);
    if (!res?.ok) { setState("failed"); return; }
    const data = await res.json();
    setAppeal(data.appeal);
    setCanReview(data.canReview === true);
    setState("ready");
  }, [orgId, caseId]);
  useEffect(() => { void load(); }, [load, status]);

  async function save(method: "POST" | "PATCH", body: object, success: string, failure: string) {
    setSaving(true);
    const r = await mutate("/api/standards/appeals", { method, body: { orgId, ...body } }, { success, failure });
    setSaving(false);
    if (!r.ok) return;
    setText("");
    setDecision("");
    await load();
    onChange();
  }

  if (state === "loading") return null;
  if (state === "failed") {
    return <p role="alert" className="text-sm">Couldn&apos;t load this case&apos;s appeal. <button type="button" className="underline" onClick={() => { void load(); }}>Try again</button></p>;
  }
  if (!appeal && !["resolved", "closed"].includes(status)) return null;
  return (
    <div className="space-y-2 border-t border-border pt-4">
      <p className="text-xs font-medium text-muted-foreground">Appeal</p>
      {!appeal ? (
        <>
          <Textarea label="Record an appeal the member gave you" maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} />
          <Button size="sm" variant="secondary" loading={saving} disabled={!text.trim()} onClick={() => save("POST", { caseId, body: text.trim() }, "Appeal recorded", "The appeal wasn't recorded. Try again.")}>Record appeal</Button>
        </>
      ) : (
        <>
          <p className="whitespace-pre-wrap text-sm">{appeal.body}</p>
          {appeal.decision ? (
            <p className="text-sm"><span className="font-medium">{appealDecisionLabel(appeal.decision)}</span>{appeal.reviewer_name ? `, ${appeal.reviewer_name}` : ""}. {appeal.answer}</p>
          ) : !canReview ? (
            <p className="text-sm text-muted-foreground">Answer by {formatDate(appeal.answer_by)}. You took part in this decision, so another officer has to review it.</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Answer by {formatDate(appeal.answer_by)}. The member reads your answer, so leave out details from the case.</p>
              <Select label="Decision" value={decision} onChange={(e) => setDecision(e.target.value)} options={[{ value: "", label: "Choose a decision" }, ...APPEAL_DECISIONS.map((d) => ({ value: d.value, label: d.label }))]} />
              <Textarea label="Answer to the member" maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} />
              <Button size="sm" loading={saving} disabled={!decision || !text.trim()} onClick={() => save("PATCH", { appealId: appeal.id, decision, answer: text.trim() }, "Answer sent", "The answer wasn't sent. Try again.")}>Send the answer</Button>
            </>
          )}
        </>
      )}
    </div>
  );
}
