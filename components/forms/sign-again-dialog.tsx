"use client";

import { useState } from "react";
import { Button, Modal } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";

/** After an officer changes a form people already signed. Closing it keeps their signatures. */
export function SignAgainDialog({ orgId, form, onClose }: {
  orgId: string;
  form: { id: string; title: string; signed: number };
  onClose: (asked: boolean) => void;
}) {
  const [saving, setSaving] = useState(false);
  const people = form.signed === 1 ? "1 person" : `${form.signed} people`;

  async function askAgain() {
    setSaving(true);
    const r = await mutate(`/api/forms/${form.id}/new-signatures`, { method: "POST", body: { orgId } }, {
      success: `${people} will be asked to sign the new version`, failure: "Nobody was asked to sign again. Try again.",
    });
    setSaving(false);
    if (r.ok) onClose(true);
  }

  return (
    <Modal
      open
      onClose={() => onClose(false)}
      title="Ask people to sign again?"
      footer={
        <>
          <Button variant="secondary" onClick={() => onClose(false)} disabled={saving}>Keep their signatures</Button>
          <Button onClick={() => { void askAgain(); }} loading={saving}>Ask for new signatures</Button>
        </>
      }
    >
      <p className="text-sm">
        {people} signed &quot;{form.title}&quot; before you changed it. What they signed is kept as it was. If the change matters, ask them to sign the new version too.
      </p>
    </Modal>
  );
}
