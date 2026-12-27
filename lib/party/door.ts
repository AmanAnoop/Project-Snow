import type { DoorAnswer } from "@/lib/event-door";

export type DoorKind = "member" | "guest" | "recruit" | "rsvp";
export interface DoorPerson { kind: DoorKind; id: string; name: string; stands: "new" | "inside" | "left" | "turned_away"; with: string | null }
export interface DoorCounts { inside: number; capacity: number | null; members: number; guests: number; recruits: number }
export interface DoorList { event: string; keeps_list: boolean; counts: DoorCounts; people: DoorPerson[] }

/** What a phone sends for one step. The key is the same for every try, so a step is saved once. */
export type DoorStep =
  | { action: "admit"; kind: DoorKind; id: string; clientKey: string; override?: string }
  | { action: "pass"; token: string; clientKey: string; override?: string }
  | { action: "walk_in"; name: string; clientKey: string; override?: string }
  | { action: "leave"; kind: DoorKind; id: string; clientKey: string }
  | { action: "turn_away"; kind: DoorKind; id: string; clientKey: string; reason: string }
  | { action: "undo"; logId: string; clientKey: string }
  /** Only that an ID was looked at. Never what is on it. */
  | { action: "id_checked"; logId: string; clientKey: string };

export interface DoorResult extends DoorCounts { result: string; kind?: DoorKind; id?: string; name?: string; log_id?: string }

/** Someone waits: a person at the door decides. */
export const HOLDS: Record<string, { title: string; message: string }> = {
  full: { title: "Full", message: "Wait until someone leaves." },
  host_outside: { title: "Host not inside", message: "The member who invited them comes in first." },
  ask_officer: { title: "Ask an officer", message: "An officer looks at this one." },
  turned_away: { title: "Turned away earlier", message: "Ask whoever turned them away." },
  used: { title: "Pass already used", message: "They were inside and left. Find them by name to let them back in." },
};
const REFUSED: Record<string, string> = {
  not_on_list: "They aren't on this event's list.",
  event_over: "This event is over, so the pass has stopped.",
  not_inside: "They aren't inside.",
};

/** The large answer after a scan or a tap. Only "in" is green. */
export function answerFor(r: DoorResult): DoorAnswer {
  const name = r.name ?? null;
  if (r.result === "in") return { state: "in", name, photoUrl: null, points: 0, at: null, row: null };
  if (r.result === "already") return { state: "already", name, photoUrl: null, at: null };
  if (r.result === "id_checked" || r.result === "left" || (r.result === "turned_away" && r.log_id)) return { state: "done" };
  if (r.result === "undone") return { state: "undone", changed: true };
  const hold = HOLDS[r.result];
  if (hold) return { state: "hold", name, ...hold };
  return { state: "refused", message: REFUSED[r.result] ?? "That wasn't saved. Try again." };
}

/** One sentence for the list of steps that aren't saved yet, or null when the step is done. */
export function notDone(step: DoorStep, r: DoorResult): string | null {
  // Sent again after a lost answer: it had been saved the first time.
  if (r.result === "already" || (step.action === "leave" && r.result === "not_inside")) return null;
  if (["in", "left", "turned_away", "undone", "id_checked"].includes(r.result) && !(r.result === "turned_away" && step.action !== "turn_away")) return null;
  const a = answerFor(r);
  return a.state === "hold" ? `${a.title}. ${a.message}` : a.state === "refused" ? a.message : null;
}

export type Fill = "open" | "nearly" | "full";
/** Nearly full from 90%. */
export function fillOf({ inside, capacity }: Pick<DoorCounts, "inside" | "capacity">): Fill {
  if (capacity === null) return "open";
  return inside >= capacity ? "full" : inside >= capacity * 0.9 ? "nearly" : "open";
}
