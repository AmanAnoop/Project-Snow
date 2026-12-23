"use client";

import { useCallback, useEffect, useState } from "react";
import { Star } from "lucide-react";
import toast from "react-hot-toast";
import { Button, Card, CardHeader, Textarea } from "@/components/ui";

interface Summary {
  responses: number;
  average: number | null;
  by_rating: Record<string, number>;
  comments: string[];
}

/**
 * The short survey after an event: a 1 to 5 rating and an optional comment
 * from people who came. Officers see the results without names.
 */
export function EventSurveyCard({ eventId }: { eventId: string }) {
  const [loaded, setLoaded] = useState(false);
  const [canAnswer, setCanAnswer] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/events/${eventId}/survey`);
    if (res.ok) {
      const data = await res.json();
      setCanAnswer(Boolean(data.canAnswer));
      if (data.mine) {
        setRating(data.mine.rating);
        setComment(data.mine.comment ?? "");
        setSaved(true);
      }
      setSummary(data.summary ?? null);
    }
    setLoaded(true);
  }, [eventId]);

  useEffect(() => { void load(); }, [load]);

  async function submit() {
    if (!rating) return;
    setSaving(true);
    const res = await fetch(`/api/events/${eventId}/survey`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rating, comment: comment.trim() || undefined }),
    });
    setSaving(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error((data as { error?: string }).error ?? "Couldn't save your answer. Try again.");
      return;
    }
    toast.success(saved ? "Your answer was updated" : "Thanks for your feedback");
    setSaved(true);
    void load();
  }

  if (!loaded || (!canAnswer && !saved && !summary)) return null;

  return (
    <Card>
      <CardHeader title="How was it?" description="A quick rating helps officers plan the next one." />
      {(canAnswer || saved) && (
        <div className="space-y-3">
          <div role="radiogroup" aria-label="Rating from 1 to 5" className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                aria-label={`${n} out of 5`}
                onClick={() => setRating(n)}
                className="flex h-11 w-11 items-center justify-center rounded-md text-muted hover:text-foreground"
              >
                <Star size={22} aria-hidden className={rating !== null && n <= rating ? "fill-current text-foreground" : ""} />
              </button>
            ))}
          </div>
          <Textarea
            label="Anything to add? (optional)"
            value={comment}
            maxLength={1000}
            onChange={(e) => setComment(e.target.value)}
          />
          <Button size="sm" onClick={submit} loading={saving} disabled={!rating}>
            {saved ? "Update my answer" : "Send"}
          </Button>
        </div>
      )}
      {summary && (
        <div className="mt-4 border-t border-border pt-3">
          <p className="m-0 text-sm text-foreground">
            {summary.responses === 0
              ? "No answers yet."
              : `${summary.average ?? "—"} out of 5 from ${summary.responses} ${summary.responses === 1 ? "person" : "people"}`}
          </p>
          {summary.comments.length > 0 && (
            <ul className="m-0 mt-2 list-none space-y-1.5 p-0">
              {summary.comments.slice(0, 20).map((c, i) => (
                <li key={i} className="text-sm text-muted">&ldquo;{c}&rdquo;</li>
              ))}
            </ul>
          )}
          <p className="m-0 mt-2 text-xs text-muted">Answers are shown without names.</p>
        </div>
      )}
    </Card>
  );
}
