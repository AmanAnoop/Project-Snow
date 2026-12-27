"use client";

import { useState, useEffect, useCallback } from "react";
import { Plus, Trophy } from "lucide-react";
import toast from "react-hot-toast";
import { toastResponseError } from "@/lib/client/mutate";
import {
  Badge, Button, Card, CardHeader, EmptyState, Input, Modal, Select,
} from "@/components/ui";
import {
  advanceWinner,
  BRACKET_TYPES,
  champion,
  matchPlayable,
  settleBracket,
  type BracketType,
} from "@/lib/tournament-bracket";

interface Match {
  id: string;
  team1: string;
  team2: string;
  score1: number | null;
  score2: number | null;
  winner: string | null;
}

interface Round {
  name: string;
  matches: Match[];
}

interface Bracket {
  id: string;
  title: string;
  status: string;
  bracket_data: { type: string; teams: string[]; rounds: Round[] };
}

export function TournamentBracketManager({ orgId }: { orgId: string }) {
  const [brackets, setBrackets] = useState<Bracket[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [bracketType, setBracketType] = useState<BracketType>("single_elimination");
  const [teamsText, setTeamsText] = useState("");
  const [selected, setSelected] = useState<Bracket | null>(null);
  /** The played match whose result is being changed. */
  const [correcting, setCorrecting] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/tournaments/brackets?orgId=${orgId}`);
    if (res.ok) {
      const { brackets: data } = await res.json();
      setBrackets(data);
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  async function createBracket() {
    const teams = teamsText.split("\n").map((t) => t.trim()).filter(Boolean);
    if (!title || teams.length < 2) {
      toast.error("Need a title and at least 2 teams");
      return;
    }
    const res = await fetch("/api/tournaments/brackets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, title, teams, bracketType }),
    });
    if (res.ok) {
      toast.success("Bracket created");
      setCreateOpen(false);
      setTitle("");
      setTeamsText("");
      load();
    } else void toastResponseError(res, "Failed to create bracket");
  }

  async function reportScore(bracketId: string, roundIdx: number, matchId: string, winner: string, score1: number, score2: number) {
    const bracket = brackets.find((b) => b.id === bracketId);
    if (!bracket) return;
    const type = (bracket.bracket_data.type ?? "single_elimination") as BracketType;
    const rounds = advanceWinner(
      bracket.bracket_data.rounds,
      roundIdx,
      matchId,
      winner,
      score1,
      score2,
      type,
    );

    const res = await fetch("/api/tournaments/brackets", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: bracketId, rounds }),
    });
    if (!res.ok) { void toastResponseError(res, "Failed to save the score"); return; }
    setBrackets((prev) => prev.map((b) =>
      b.id === bracketId ? { ...b, bracket_data: { ...b.bracket_data, rounds } } : b,
    ));
    setSelected((open) => (open?.id === bracketId ? { ...open, bracket_data: { ...open.bracket_data, rounds } } : open));
    setCorrecting(null);
    toast.success("Score updated");
  }

  // Brackets saved before byes moved on by themselves are settled when shown.
  const shownType = (selected?.bracket_data.type ?? "single_elimination") as BracketType;
  const shownRounds = selected ? settleBracket(selected.bracket_data.rounds, shownType) : [];
  const winner = champion(shownRounds, shownType);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Tournament brackets"
          icon={<Trophy size={16} />}
          action={<Button size="sm" icon={<Plus size={14} />} onClick={() => setCreateOpen(true)}>Create bracket</Button>}
        />
        {brackets.length === 0 ? (
          <EmptyState icon={<Trophy size={20} />} title="No brackets yet" description="Create a single-, double-, or round-robin bracket for your tournament." />
        ) : (
          <div className="space-y-2">
            {brackets.map((b) => (
              <button
                key={b.id}
                onClick={() => setSelected(b)}
                className="w-full flex items-center justify-between p-3 rounded-lg border border-border hover:border-sports-300 transition-colors text-left"
              >
                <div>
                  <p className="font-medium text-sm">{b.title}</p>
                  <p className="text-xs text-muted-foreground">{b.bracket_data.teams.length} teams · {b.bracket_data.type.replace("_", " ")}</p>
                </div>
                <Badge label={b.status} color={b.status === "active" ? "green" : "gray"} />
              </button>
            ))}
          </div>
        )}
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create tournament bracket" footer={<><Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={createBracket}>Create</Button></>}>
        <div className="space-y-3">
          <Input label="Tournament name" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Spring Invitational" />
          <Select
            label="Bracket type"
            value={bracketType}
            onChange={(e) => setBracketType(e.target.value as BracketType)}
            options={BRACKET_TYPES.map((t) => ({ value: t.value, label: t.label }))}
          />
          <p className="text-xs text-muted-foreground">
            {BRACKET_TYPES.find((t) => t.value === bracketType)?.description}
          </p>
          <div>
            <label className="text-sm font-medium block mb-1">Teams (one per line)</label>
            <textarea className="w-full min-h-[120px] rounded-lg border border-border bg-background px-3 py-2 text-sm" placeholder={"Team Alpha\nTeam Beta\nTeam Gamma\nTeam Delta"} value={teamsText} onChange={(e) => setTeamsText(e.target.value)} />
          </div>
        </div>
      </Modal>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.title ?? ""} size="lg">
        {selected && (
          <div className="overflow-x-auto">
            {winner && <p className="mb-3 text-sm font-semibold text-green-600">Champion: {winner}</p>}
            <div className="flex gap-6 min-w-max pb-4">
              {shownRounds.map((round, ri) => (
                <div key={round.name} className="w-48 flex-shrink-0">
                  <p className="text-xs font-medium text-muted-foreground mb-2">{round.name}</p>
                  <div className="space-y-3">
                    {round.matches.map((m) => (
                      <div key={m.id} className="border border-border rounded-lg p-2 text-sm space-y-1">
                        <div className={`flex justify-between ${m.winner === m.team1 ? "font-bold text-green-600" : ""}`}>
                          <span>{m.team1}</span>
                          {m.score1 !== null && <span>{m.score1}</span>}
                        </div>
                        <div className={`flex justify-between ${m.winner === m.team2 ? "font-bold text-green-600" : ""}`}>
                          <span>{m.team2}</span>
                          {m.score2 !== null && <span>{m.score2}</span>}
                        </div>
                        {m.winner && m.team1 !== "BYE" && m.team2 !== "BYE" && correcting !== m.id && (
                          <Button size="sm" variant="ghost" className="w-full text-xs" aria-label={`Correct the result of ${m.team1} v ${m.team2}`} onClick={() => setCorrecting(m.id)}>Correct</Button>
                        )}
                        {(matchPlayable(m) || correcting === m.id) && (
                          <div className="flex gap-1 pt-1">
                            <Button size="sm" variant="secondary" className="flex-1 text-xs" onClick={() => reportScore(selected.id, ri, m.id, m.team1, 1, 0)}>{m.team1.split(" ")[0]} W</Button>
                            <Button size="sm" variant="secondary" className="flex-1 text-xs" onClick={() => reportScore(selected.id, ri, m.id, m.team2, 0, 1)}>{m.team2.split(" ")[0]} W</Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
