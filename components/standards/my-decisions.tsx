"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Textarea } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { appealDecisionLabel } from "@/lib/standards-appeals";
import { formatDate } from "@/lib/utils";

interface Decision {
  case_id: string;
  decided_on: string | null;
  body: string | null;
  answer_by: string | null;
  decision: string | null;
  answer: string | null;
}

/** Standards decisions about me: appeal one, and follow the answer. Nothing else from the case is ever sent here. */
export function MyDecisions({ orgId }: { orgId: string }) {
  const [rows, setRows] = useState<Decision[]>([]);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/standards/appeals?org_id=${encodeURIComponent(orgId)}`).catch(() => null);
    setFailed(!res?.ok);
    if (res?.ok) setRows((await res.json()).mine as Decision[]);
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  async function appeal(caseId: string) {
    setSaving(true);
    const r = await mutate("/api/standards/appeals", { body: { orgId, caseId, body: text[caseId]?.trim() } }, { success: "Appeal sent", failure: "Your appeal wasn't sent. Try again." });
    setSaving(false);
    if (r.ok) await load();
  }

  if (failed) {
    return <p role="alert" className="text-sm">Couldn&apos;t load decisions about you. <button type="button" className="underline" onClick={() => { void load(); }}>Try again</button></p>;
  }
  return rows.map((row) => (
    <Card key={row.case_id} className="space-y-2">
      <h2 className="text-sm font-semibold">Standards decision{row.decided_on ? `, ${formatDate(row.decided_on)}` : ""}</h2>
      {row.body === null ? (
        <>
          <p className="text-sm text-muted-foreground">If you think it&apos;s wrong, you can appeal once. Someone who wasn&apos;t part of the decision answers.</p>
          <Textarea label="Why you're appealing" maxLength={5000} value={text[row.case_id] ?? ""} onChange={(e) => setText({ ...text, [row.case_id]: e.target.value })} />
          <Button loading={saving} disabled={!text[row.case_id]?.trim()} onClick={() => appeal(row.case_id)}>Appeal this decision</Button>
        </>
      ) : (
        <>
          <p className="text-sm font-medium">{row.decision ? appealDecisionLabel(row.decision) : `Waiting for an answer${row.answer_by ? ` by ${formatDate(row.answer_by)}` : ""}`}</p>
          {row.answer && <p className="whitespace-pre-wrap text-sm">{row.answer}</p>}
          <details><summary className="cursor-pointer text-sm text-muted-foreground">What you wrote</summary><p className="mt-1 whitespace-pre-wrap text-sm">{row.body}</p></details>
        </>
      )}
    </Card>
  ));
}
