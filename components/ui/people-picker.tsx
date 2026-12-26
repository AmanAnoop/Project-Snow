"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar, AvatarStack } from "./avatar";
import { EmptyState } from "./feedback";
import { SearchInput } from "./field";

export interface PickerPerson {
  id: string;
  name: string;
  src?: string | null;
  /** Tells two people with the same name apart: "Junior", "Treasurer". */
  detail?: string;
}

export interface PickerGroup {
  id: string;
  /** "Everyone", "New members", "Owes dues" */
  label: string;
  memberIds: string[];
}

export interface PeoplePickerProps {
  /** Only people the viewer may see and choose. */
  people: PickerPerson[];
  groups?: PickerGroup[];
  value: string[];
  onChange: (ids: string[]) => void;
  /** The usual people, shown first. */
  suggested?: string[];
  /** Choose one person instead of several. */
  single?: boolean;
  /** What the choice is for: "Who's driving?" */
  label: string;
  /** How many faces show before "Show all". */
  firstFaces?: number;
}

/** "José" is found by "jose". */
function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function matchesPerson(person: PickerPerson, query: string): boolean {
  const text = plain(`${person.name} ${person.detail ?? ""}`);
  return plain(query).split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

/** Adds a group, or takes it away when all of it is already chosen. Nobody is counted twice. */
export function toggleGroup(value: string[], memberIds: string[]): string[] {
  const chosen = new Set(value);
  const all = memberIds.length > 0 && memberIds.every((id) => chosen.has(id));
  for (const id of memberIds) {
    if (all) chosen.delete(id);
    else chosen.add(id);
  }
  return [...chosen];
}

/** Faces first, groups second, search third. Always shows the final count. */
export function PeoplePicker({ people, groups = [], value, onChange, suggested = [], single, label, firstFaces = 12 }: PeoplePickerProps) {
  const [query, setQuery] = React.useState("");
  const [view, setView] = React.useState<"first" | "all" | "chosen">("first");
  const [needsReview, setNeedsReview] = React.useState(false);

  const byId = React.useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const chosen = React.useMemo(() => new Set(value.filter((id) => byId.has(id))), [value, byId]);
  const hasRemovedPeople = value.some((id) => !byId.has(id));
  const reviewRequired = hasRemovedPeople || needsReview;
  React.useEffect(() => {
    if (!hasRemovedPeople) return;
    setNeedsReview(true);
    onChange([...chosen]);
  }, [chosen, hasRemovedPeople, onChange]);
  const usualFirst = React.useMemo(() => {
    const usual = [...new Set(suggested)].flatMap((id) => byId.get(id) ?? []);
    const usualIds = new Set(usual.map((p) => p.id));
    return [...usual, ...people.filter((p) => !usualIds.has(p.id))];
  }, [people, suggested, byId]);

  const chosenPeople = usualFirst.filter((p) => chosen.has(p.id));
  const searching = query.trim() !== "";
  const matches = searching ? usualFirst.filter((p) => matchesPerson(p, query)) : view === "chosen" ? chosenPeople : usualFirst;
  const shown = searching || view !== "first" ? matches : matches.slice(0, firstFaces);

  function toggle(id: string) {
    if (single) onChange(chosen.has(id) ? [] : [id]);
    else onChange(chosen.has(id) ? [...chosen].filter((other) => other !== id) : [...chosen, id]);
  }

  if (people.length === 0 && !reviewRequired) return <EmptyState title="No one to choose yet" />;

  return (
    <div role="group" aria-label={label} className="flex flex-col gap-4">
      {shown.length > 0 ? (
        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(72px,1fr))] gap-1 p-0">
          {shown.map((person) => {
            const on = chosen.has(person.id);
            return (
              <li key={person.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={person.detail ? `${person.name}, ${person.detail}` : person.name}
                  title={person.name}
                  onClick={() => toggle(person.id)}
                  className={cn("flex h-full w-full flex-col items-center gap-1 rounded-control px-1 py-2 text-center transition-colors duration-fast hover:bg-bg-subtle", on && "bg-bg-subtle")}
                >
                  <span className="relative" aria-hidden>
                    <Avatar name={person.name} src={person.src} size="lg" />
                    {on && (
                      <span className="absolute -bottom-0.5 -right-0.5 flex size-5 items-center justify-center rounded-full bg-ink text-ink-foreground ring-2 ring-bg-raised">
                        <Check size={12} strokeWidth={3} />
                      </span>
                    )}
                  </span>
                  <span className={cn("line-clamp-2 w-full break-words text-xs leading-4", on ? "font-semibold text-foreground" : "text-muted")}>{person.name}</span>
                  {person.detail && <span className="w-full truncate text-[11px] leading-3 text-tertiary">{person.detail}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title={people.length === 0 ? "No one to choose yet" : searching ? `No one matches "${query.trim()}"` : "No one chosen yet"} className="py-2" />
      )}

      {!searching && view === "first" && matches.length > shown.length && (
        <button type="button" onClick={() => setView("all")} className="min-h-11 self-start text-[13px] font-medium text-foreground underline underline-offset-4">
          Show all {matches.length}
        </button>
      )}

      {!single && groups.length > 0 && (
        <div role="group" aria-label="Groups" className="flex flex-wrap gap-2">
          {groups.map((group) => {
            // Only people on this list, so a group cannot add someone the viewer can't see.
            const ids = [...new Set(group.memberIds)].filter((id) => byId.has(id));
            const inside = ids.filter((id) => chosen.has(id)).length;
            const state = ids.length > 0 && inside === ids.length ? true : inside > 0 ? "mixed" : false;
            return (
              <button
                key={group.id}
                type="button"
                aria-pressed={state}
                disabled={ids.length === 0}
                onClick={() => onChange(toggleGroup([...chosen], ids))}
                className={cn(
                  "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-[13px] font-medium transition-colors duration-fast disabled:opacity-50",
                  state === true ? "border-ink bg-ink text-ink-foreground" : state === "mixed" ? "border-foreground text-foreground" : "border-border text-foreground hover:bg-bg-subtle",
                )}
              >
                {group.label}
                <span className="font-normal opacity-80">{state === "mixed" ? `${inside} of ${ids.length}` : ids.length}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="sticky bottom-0 bg-bg-raised pt-2">
        {people.length > 0 && (
          <div onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
          }}>
            <SearchInput value={query} onChange={setQuery} placeholder="Search by name" />
          </div>
        )}
        <div className="mt-2 flex min-h-14 items-center gap-3 border-t border-border py-1">
          {chosenPeople.length > 0 && <span aria-hidden><AvatarStack people={chosenPeople} max={3} size="sm" /></span>}
          <div className="min-w-0 flex-1">
            <p aria-live="polite" className="text-sm font-semibold text-foreground">
              {single ? chosenPeople[0]?.name ?? "No one chosen" : chosen.size === 0 ? "No one chosen" : chosen.size === 1 ? "1 person" : `${chosen.size} people`}
            </p>
          </div>
          {!single && chosen.size > 0 && (
            <>
              <button type="button" onClick={() => { setQuery(""); setView(view === "chosen" ? "first" : "chosen"); }} className="min-h-11 px-1 text-[13px] font-medium text-foreground underline underline-offset-4">
                {view === "chosen" ? "Back" : "See who"}
              </button>
              <button type="button" onClick={() => { onChange([]); setView("first"); }} className="min-h-11 px-1 text-[13px] font-medium text-muted underline underline-offset-4">Clear</button>
            </>
          )}
        </div>
        {reviewRequired && (
          <div className="border-t border-border pt-2">
            <p role="status" className="text-xs text-muted">We removed people who left the list. Check who is still selected.</p>
            <button type="button" data-review-required onClick={() => setNeedsReview(false)} className="min-h-11 text-[13px] font-medium text-foreground underline underline-offset-4">
              Use updated selection
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
