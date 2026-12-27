"use client";

import { useState } from "react";
import { Button, Modal, Select } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { CONSENT_SOURCES, textConsentLine, textConsentOf } from "@/lib/pnm-text-consent";
import type { PnmLead } from "@/types";

interface TextConsentProps {
  lead: PnmLead;
  timeZone: string;
  onChange: (lead: PnmLead) => void;
}

/** A recruit's text consent: when and how they agreed, and a way to record or take back an answer given to an officer. */
export function TextConsent({ lead, timeZone, onChange }: TextConsentProps) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<string>(CONSENT_SOURCES[0].value);
  const [saving, setSaving] = useState(false);
  const state = textConsentOf(lead);

  async function save(agreed: boolean) {
    setSaving(true);
    const r = await mutate<PnmLead>("/api/pnm", {
      method: "PATCH",
      body: { id: lead.id, communicationConsent: agreed, ...(agreed ? { consentSource: source } : {}) },
    }, { success: agreed ? "Consent recorded" : "They won't get texts", failure: "That wasn't saved. Try again." });
    setSaving(false);
    if (!r.ok) return;
    setOpen(false);
    onChange({ ...lead, ...r.data });
  }

  return (
    <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span>{textConsentLine(lead, timeZone)}</span>
      {state === "no" && <Button size="sm" variant="ghost" onClick={() => setOpen(true)} aria-label={`Record text consent for ${lead.full_name}`}>They agreed</Button>}
      {state === "yes" && <Button size="sm" variant="ghost" loading={saving} onClick={() => save(false)} aria-label={`Take back text consent for ${lead.full_name}`}>Take back</Button>}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`${lead.full_name} agreed to texts`}
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={saving} onClick={() => save(true)}>Record</Button></>}
      >
        <div className="space-y-3">
          <p className="text-sm">Record this only if they told you they want texts from the chapter. Your name and today&apos;s date are kept with it.</p>
          <Select label="How did they agree?" value={source} onChange={(e) => setSource(e.target.value)} options={CONSENT_SOURCES.map((s) => ({ value: s.value, label: s.label }))} />
        </div>
      </Modal>
    </div>
  );
}
