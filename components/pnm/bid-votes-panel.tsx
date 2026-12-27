"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Gavel } from "lucide-react";
import toast from "react-hot-toast";
import { mutate, type MutateResult } from "@/lib/client/mutate";
import { formatInZone } from "@/lib/datetime";
import { Badge, Button, Card, EmptyState, Select, Skeleton } from "@/components/ui";
import { THRESHOLD_OPTIONS, thresholdLabel, type BallotChoice } from "@/lib/recruitment-vote";
import { OPEN_STAGES, stageOf, stageRank } from "@/lib/recruitment";
import type { BidVoteView } from "@/app/api/pnm/bid-votes/route";
import type { PnmLead } from "@/types";

interface Props {
  orgId: string;
  timeZone: string;
  /** PNMs the caller can see (empty for general members). */
  leads: PnmLead[];
  /** Called after a vote closes, so the board can refresh stages. */
  onChanged?: () => void;
}

/** Turned away: what is on screen may be out of date, so it is loaded again. */
const refused = (r: MutateResult<unknown>) => !r.ok && (r.status === 401 || r.status === 403);

const CHOICE_LABEL: Record<BallotChoice, string> = { yes: "Yes", no: "No", abstain: "Abstain" };

/** Another chapter starts from nothing: no votes, counts or controls carry over. */
export function BidVotesPanel(props: Props) {
  return <ChapterBidVotes key={props.orgId} {...props} />;
}

function ChapterBidVotes({ orgId, timeZone, leads, onChanged }: Props) {
  const [votes, setVotes] = useState<BidVoteView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [isLead, setIsLead] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pnmId, setPnmId] = useState("");
  const [eligibility, setEligibility] = useState<"members" | "officers">("members");
  const [threshold, setThreshold] = useState("2/3");

  /** The newest load. An older one, or one for a chapter no longer on screen, changes nothing. */
  const latest = useRef(0);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => { shown.current = false; latest.current += 1; };
  }, []);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    const res = await fetch(`/api/pnm/bid-votes?org_id=${encodeURIComponent(orgId)}`).catch(() => new Response(null, { status: 503 }));
    const data = res.ok ? ((await res.json().catch(() => null)) as { votes: BidVoteView[]; isLead: boolean; unavailable?: boolean } | null) : null;
    if (mine !== latest.current) return;
    // A failed load isn't "no votes", and nothing from before stays: the person may no longer be allowed to see it.
    setFailed(!data);
    setVotes(data?.votes ?? []);
    setIsLead(Boolean(data?.isLead));
    setUnavailable(Boolean(data?.unavailable));
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  const openPnmIds = new Set((votes ?? []).filter((v) => v.status === "open").map((v) => v.pnm_id));
  const candidates = leads.filter((l) => {
    const s = stageOf(l);
    return OPEN_STAGES.includes(s) && stageRank(s) < stageRank("bid_extended") && !openPnmIds.has(l.id);
  });

  async function openVote() {
    if (!pnmId) return;
    setBusy("open");
    const r = await mutate("/api/pnm/bid-votes", { method: "POST", body: { orgId, pnmId, eligibility, threshold } }, { success: "Vote opened" });
    if (!shown.current) return;
    setBusy(null);
    if (r.ok) setPnmId("");
    if (r.ok || refused(r)) void load();
  }

  async function cast(voteId: string, choice: BallotChoice) {
    setBusy(voteId);
    const r = await mutate("/api/pnm/bid-votes/ballot", { method: "POST", body: { orgId, voteId, choice } }, { success: "Your vote is in" });
    if (!shown.current) return;
    setBusy(null);
    if (refused(r)) void load();
    if (r.ok) setVotes((prev) => (prev ?? []).map((v) => (v.id === voteId ? { ...v, myChoice: choice } : v)));
  }

  async function finish(voteId: string, action: "close" | "cancel") {
    setBusy(voteId);
    const r = await mutate<{ outcome?: string }>(
      "/api/pnm/bid-votes",
      { method: "PATCH", body: { orgId, voteId, action } },
      { success: action === "cancel" ? "Vote cancelled" : undefined },
    );
    if (!shown.current) return;
    setBusy(null);
    if (refused(r)) void load();
    if (r.ok) {
      if (action === "close") {
        toast.success(r.data.outcome === "passed" ? "Vote passed — moved to Bid voted" : "Vote closed — did not pass");
      }
      void load();
      onChanged?.();
    }
  }

  if (votes === null) return <Skeleton className="h-32 w-full" />;

  if (failed) {
    return (
      <Card padding="sm">
        <p role="alert" className="text-sm mb-3">Couldn&apos;t load the bid votes.</p>
        <Button size="sm" variant="secondary" onClick={() => { void load(); }}>Try again</Button>
      </Card>
    );
  }

  const open = votes.filter((v) => v.status === "open");
  const past = votes.filter((v) => v.status !== "open");

  return (
    <div className="space-y-4">
      <Card padding="sm">
        <p className="text-sm text-muted-foreground">
          Each eligible member votes once: yes, no or abstain. Your vote is private to you.
          The count is taken when the vote closes, and only people who can still vote then are counted.
          {isLead
            ? " You can see the counts because you run recruitment. A vote passes when the yes share of yes + no votes reaches the threshold; abstentions don't count either way."
            : " Results are seen only by the people who manage recruitment."}
        </p>
      </Card>

      {unavailable && (
        <Card padding="sm">
          <p className="text-sm text-muted-foreground">Bid votes are not available yet — the database update for recruitment hasn&apos;t been applied.</p>
        </Card>
      )}

      {isLead && !unavailable && (
        <Card padding="sm">
          <p className="text-sm font-semibold mb-3">Open a bid vote</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select
              label="Recruit"
              value={pnmId}
              onChange={(e) => setPnmId(e.target.value)}
              placeholder={candidates.length ? "Choose a recruit" : "No recruits ready for a vote"}
              options={candidates.map((l) => ({ value: l.id, label: l.full_name }))}
            />
            <Select
              label="Who votes"
              value={eligibility}
              onChange={(e) => setEligibility(e.target.value as "members" | "officers")}
              options={[
                { value: "members", label: "All active members" },
                { value: "officers", label: "Officers only" },
              ]}
            />
            <Select
              label="Pass threshold"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              options={THRESHOLD_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            />
          </div>
          <div className="mt-3 flex justify-end">
            <Button size="sm" onClick={openVote} disabled={!pnmId} loading={busy === "open"}>
              Open vote
            </Button>
          </div>
        </Card>
      )}

      {open.length === 0 ? (
        <EmptyState icon={<Gavel size={20} />} title="No open bid votes" description={isLead ? "Open a vote for a recruit above." : "When a vote opens, it shows up here."} />
      ) : (
        <div className="space-y-2">
          <p className="text-sm font-semibold">Open votes</p>
          {open.map((v) => (
            <Card key={v.id} padding="sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-sm">{v.pnm_name}</p>
                  <p className="text-xs text-muted-foreground">
                    {v.eligibility === "officers" ? "Officers only" : "All active members"} · {thresholdLabel({ numerator: v.threshold_numerator, denominator: v.threshold_denominator })} · opened {formatInZone(v.opened_at, "dateTime", timeZone)}
                  </p>
                  {v.tally && (
                    <p className="text-xs text-muted-foreground mt-1">
                      {v.tally.yes} yes · {v.tally.no} no · {v.tally.abstain} abstain — {v.tally.turnout} of {v.tally.eligible} voted
                      {v.tally.yesPercent !== null ? ` · ${v.tally.yesPercent}% yes` : ""}
                      {" · "}{v.tally.passed ? "passing" : "not passing"}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {v.myChoice ? (
                    <Badge label={`You voted ${CHOICE_LABEL[v.myChoice].toLowerCase()}`} color="blue" />
                  ) : (
                    (["yes", "no", "abstain"] as const).map((c) => (
                      <Button
                        key={c}
                        size="sm"
                        variant={c === "yes" ? "primary" : "secondary"}
                        disabled={busy === v.id}
                        onClick={() => cast(v.id, c)}
                        aria-label={`Vote ${CHOICE_LABEL[c].toLowerCase()} on ${v.pnm_name}`}
                      >
                        {CHOICE_LABEL[c]}
                      </Button>
                    ))
                  )}
                  {isLead && (
                    <>
                      <Button size="sm" variant="secondary" disabled={busy === v.id} onClick={() => finish(v.id, "close")}>
                        Close &amp; count
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy === v.id} onClick={() => finish(v.id, "cancel")}>
                        Cancel vote
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {isLead && past.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-semibold">Closed votes</p>
          {past.map((v) => (
            <Card key={v.id} padding="sm" className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-sm">{v.pnm_name}</p>
                <p className="text-xs text-muted-foreground">
                  {v.status === "cancelled"
                    ? "Cancelled"
                    : `${v.yes_count ?? 0} yes · ${v.no_count ?? 0} no · ${v.abstain_count ?? 0} abstain of ${v.eligible_count ?? 0} eligible`}
                  {v.closed_at ? ` · ${formatInZone(v.closed_at, "date", timeZone)}` : ""}
                </p>
              </div>
              {v.status === "closed" && (
                <Badge label={v.outcome === "passed" ? "Passed" : "Did not pass"} color={v.outcome === "passed" ? "green" : "red"} />
              )}
              {v.status === "cancelled" && <Badge label="Cancelled" color="gray" />}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
