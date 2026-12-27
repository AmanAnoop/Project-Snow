"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Card, CardHeader } from "@/components/ui";

/** A member's own choice: photos they are in are never approved for posting. */
export function PhotoChoiceCard({ orgId }: { orgId: string }) {
  const [asked, setAsked] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    fetch(`/api/photos/do-not-post?org_id=${encodeURIComponent(orgId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const { mine } = await res.json();
        if (current) setAsked(mine === true);
      })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [orgId]);

  async function choose(doNotPost: boolean) {
    setSaving(true);
    const res = await fetch("/api/photos/do-not-post", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, doNotPost }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      toast.error((await res?.json().catch(() => null))?.error ?? "Your choice wasn't saved. Try again.");
      return;
    }
    setAsked(doNotPost);
    toast.success(doNotPost ? "Saved. Photos you're in won't be posted." : "Saved. An officer approves photos you're in again before they're posted.");
  }

  return (
    <Card>
      <CardHeader title="Photos of you" description="For your chapter's posts, albums, downloads and yearbook" />
      {failed ? (
        <p className="text-sm text-muted-foreground">Couldn&apos;t load your choice. Refresh to try again.</p>
      ) : (
        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input type="checkbox" className="mt-1" checked={asked === true} disabled={asked === null || saving} onChange={(e) => choose(e.target.checked)} />
          <span>
            <span className="block text-sm font-medium">Don&apos;t post photos of me</span>
            <span className="block text-xs text-muted-foreground">Works for photos where you&apos;re listed as being in them. The person who uploaded a photo and the officers who review photos can still see it.</span>
          </span>
        </label>
      )}
    </Card>
  );
}
