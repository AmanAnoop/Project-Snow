"use client";

import { useState } from "react";
import { AvatarStack, Button, Input, QuickSheet, Textarea, type QuickStep } from "@/components/ui";

/**
 * "Message the chapter" in one sheet (#280): what to say, then the people who
 * will see it as faces with the final count. It posts an announcement, which
 * everyone with an account in the chapter sees in the app. Texts, emails and
 * smaller groups stay on the Communications page.
 */

export interface ChapterAudience {
  count: number;
  faces: Array<{ id: string; name: string; avatarUrl: string | null }>;
  notJoined: number;
}

export interface MessageValues {
  title: string;
  body: string;
  pinned: boolean;
}

const EMPTY: MessageValues = { title: "", body: "", pinned: false };
const SHOWN_FACES = 6;

export function peopleWord(n: number): string {
  return `${n} ${n === 1 ? "person" : "people"}`;
}

export interface MessageChapterSheetProps {
  open: boolean;
  onClose: () => void;
  orgId: string;
  /** Null while it loads. */
  audience: ChapterAudience | null;
  /** "loading" while the count is being checked again, "failed" when that check didn't answer. */
  audienceState?: "ready" | "loading" | "failed";
  /** Count again after a failed check. */
  onRetry?: () => void;
  /** Count once more just before posting. Null when the count couldn't be checked. */
  onRecount: () => Promise<ChapterAudience | null>;
  /** What the sheet starts with, such as a message about a new event. Keep it the same while the sheet is open. */
  initial?: MessageValues;
  /** Close this sheet and open the full announcement form, with its audience and text options, carrying what was typed. Left out where there is no full form. */
  onMore?: (values: MessageValues) => void;
  onPosted: () => void;
}

export function MessageChapterSheet({ open, onClose, orgId, audience, audienceState = "ready", onRetry, onRecount, initial = EMPTY, onMore, onPosted }: MessageChapterSheetProps) {
  const ready = audience !== null && audienceState === "ready";
  // Moving to the full form while a post is on its way could post it twice.
  const [posting, setPosting] = useState(false);
  const more = (values: MessageValues) => onMore && (
    <Button
      type="button"
      variant="ghost"
      className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal py-2 text-left"
      disabled={posting}
      onClick={() => onMore(values)}
    >
      <span className="text-[13px]">More options</span>
      <span className="text-[12px] font-normal text-muted">Choose who sees it, or text and email it too</span>
    </Button>
  );
  const steps: QuickStep<MessageValues>[] = [
    {
      id: "what",
      question: "What do you want to say?",
      content: ({ values, set }) => (
        <div className="space-y-3">
          <Input
            label="Title"
            placeholder="Chapter meeting moved to 8"
            maxLength={140}
            value={values.title}
            onChange={(e) => set({ title: e.target.value })}
          />
          <Textarea
            label="Message"
            rows={5}
            placeholder="Write it the way you'd say it."
            value={values.body}
            onChange={(e) => set({ body: e.target.value })}
          />
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-foreground">
            <input type="checkbox" className="size-5 rounded" checked={values.pinned} onChange={(e) => set({ pinned: e.target.checked })} />
            Pin it to the top
          </label>
          {more(values)}
        </div>
      ),
      check: (v) => {
        if (!v.title.trim()) return "Add a short title.";
        if (!v.body.trim()) return "Write the message.";
        return undefined;
      },
    },
    {
      id: "who",
      question: "Everyone in the chapter will see it",
      content: ({ values }) => (
        <div className="space-y-3">
          <div role="status" className="sr-only">
            {audienceState === "failed" ? "Couldn't check who will see it." : ready ? "" : "Counting who will see it."}
          </div>
          {audienceState === "failed" ? (
            <div className="space-y-2">
              <p className="text-[13px] text-foreground">Couldn&apos;t check who will see it.</p>
              {onRetry && (
                <Button type="button" variant="secondary" onClick={onRetry}>
                  Try again
                </Button>
              )}
            </div>
          ) : ready ? (
            <>
              <div className="flex items-center gap-3 rounded-control border border-border p-3">
                {audience.faces.length > 0 && (
                  <span className="inline-flex items-center" aria-hidden>
                    <AvatarStack people={audience.faces.slice(0, SHOWN_FACES).map((f) => ({ name: f.name, src: f.avatarUrl }))} max={SHOWN_FACES} size="sm" />
                    {audience.count > Math.min(audience.faces.length, SHOWN_FACES) && (
                      <span className="-ml-1.5 inline-flex size-8 items-center justify-center rounded-full bg-bg-subtle text-[11px] font-semibold text-muted ring-2 ring-bg">
                        +{audience.count - Math.min(audience.faces.length, SHOWN_FACES)}
                      </span>
                    )}
                  </span>
                )}
                <p className="text-sm font-medium text-foreground">{peopleWord(audience.count)}</p>
              </div>
              <p className="text-[13px] text-muted">
                It shows in the app for everyone with an account.
                {audience.notJoined > 0 && ` ${peopleWord(audience.notJoined)} on the roster haven't signed up yet, so they won't see it.`}
              </p>
            </>
          ) : (
            <p className="text-[13px] text-muted">Counting who will see it…</p>
          )}
          {more(values)}
        </div>
      ),
      check: () => {
        if (audienceState === "failed") return "Couldn't check who will see it. Tap Try again.";
        if (!ready) return "Still counting who will see it. Try again in a moment.";
        if (audience.count === 0) return "Nobody else in the chapter has signed up yet, so nobody would see it.";
        return undefined;
      },
    },
  ];

  async function submit(values: MessageValues): Promise<string | undefined> {
    // People may have joined or left since the faces were drawn. Post only to the number they saw.
    const shown = audience?.count ?? 0;
    setPosting(true);
    try {
      return await post(values, shown);
    } finally {
      setPosting(false);
    }
  }

  async function post(values: MessageValues, shown: number): Promise<string | undefined> {
    const now = await onRecount();
    if (!now) return "Couldn't check who will see it. Try again.";
    if (now.count !== shown) {
      if (now.count === 0) return "Nobody else in the chapter has signed up now, so nobody would see it.";
      return `It would now go to ${peopleWord(now.count)}, not ${shown}. Check who will see it, then post again.`;
    }
    let res: Response;
    try {
      res = await fetch("/api/comms/announcements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId, title: values.title.trim(), body: values.body.trim(), audience: "all", pinned: values.pinned }),
      });
    } catch {
      // It may have reached the server before the connection dropped.
      return "Couldn't reach the server. Check Announcements before posting again, in case it went through.";
    }
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return data.error ?? "The announcement wasn't posted. Try again.";
    onPosted();
    return undefined;
  }

  return (
    <QuickSheet
      open={open}
      onClose={onClose}
      title="Message the chapter"
      initial={initial}
      steps={steps}
      submitLabel={ready ? `Post to ${peopleWord(audience.count)}` : "Post"}
      onSubmit={submit}
    />
  );
}
