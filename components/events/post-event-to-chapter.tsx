"use client";

import { useState } from "react";
import { Check, Megaphone } from "lucide-react";
import { Button } from "@/components/ui";
import { MessageChapterSheet } from "@/components/comms/message-chapter-sheet";
import { useQuickSheets } from "@/hooks/use-quick-sheets";

/**
 * "Post to the chapter" after an event is published (#226): the same sheet as
 * Message the chapter, already filled in. Only for people who may post, and
 * only where that sheet is on (`short_menu`); otherwise it shows nothing.
 */
export function PostEventToChapter({ orgId, title, when, place, link }: { orgId: string; title: string; when: string; place: string; link: string }) {
  const { access, refresh, recount } = useQuickSheets(orgId);
  const [open, setOpen] = useState(false);
  const [posted, setPosted] = useState(false);
  if (!access?.canPost) return null;
  if (posted) {
    return (
      <p role="status" className="m-0 inline-flex min-h-11 items-center justify-center gap-2 text-sm text-foreground">
        <Check size={16} aria-hidden /> Posted to the chapter
      </p>
    );
  }
  return (
    <>
      <Button size="lg" variant="secondary" icon={<Megaphone size={16} />} onClick={() => setOpen(true)}>Post to the chapter</Button>
      <MessageChapterSheet
        open={open}
        onClose={() => setOpen(false)}
        orgId={orgId}
        initial={{ title: title.slice(0, 140), body: `${when}${place ? `\n${place}` : ""}\n\nDetails and RSVP: ${link}`, pinned: false }}
        audience={access.audience}
        audienceState={recount === "idle" ? "ready" : recount}
        onRetry={() => { void refresh(); }}
        onRecount={async () => (await refresh({ quiet: true }))?.audience ?? null}
        onPosted={() => setPosted(true)}
      />
    </>
  );
}
