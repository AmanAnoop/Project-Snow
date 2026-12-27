/**
 * House builder shapes and placement checks (#261). The database (migration
 * 280) is the judge of every placement; these mirror its rules so the screen
 * can answer at once and explain a refusal in plain words.
 */

export const HOUSE_TEMPLATES = ["two_story", "long_hallway", "apartment", "blank"] as const;
export type HouseTemplate = (typeof HOUSE_TEMPLATES)[number];

export interface HouseShape {
  template: HouseTemplate;
  floors: number;
  cols: number;
  rows: number;
}

export interface RoomBox {
  floor: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const HOUSE_LIMITS = { floors: 8, minCells: 4, maxCells: 40 } as const;

/** Where each starting shape begins. Every one can be changed afterwards. */
export const TEMPLATE_SHAPES: Record<HouseTemplate, HouseShape & { label: string; hint: string }> = {
  two_story: { template: "two_story", floors: 2, cols: 12, rows: 6, label: "Two-story house", hint: "Two floors of rooms" },
  long_hallway: { template: "long_hallway", floors: 1, cols: 20, rows: 5, label: "Long hallway", hint: "Rooms on both sides of one hall" },
  apartment: { template: "apartment", floors: 3, cols: 10, rows: 6, label: "Apartment", hint: "Three floors of units" },
  blank: { template: "blank", floors: 1, cols: 12, rows: 8, label: "Blank", hint: "Start from an empty floor" },
};

export function isHouseTemplate(v: unknown): v is HouseTemplate {
  return typeof v === "string" && (HOUSE_TEMPLATES as readonly string[]).includes(v);
}

/** Why a shape isn't allowed, or null. */
export function shapeProblem(shape: Pick<HouseShape, "floors" | "cols" | "rows">): string | null {
  const whole = (n: number) => Number.isInteger(n);
  if (!whole(shape.floors) || shape.floors < 1 || shape.floors > HOUSE_LIMITS.floors) return `A house has 1 to ${HOUSE_LIMITS.floors} floors.`;
  for (const n of [shape.cols, shape.rows]) {
    if (!whole(n) || n < HOUSE_LIMITS.minCells || n > HOUSE_LIMITS.maxCells) {
      return `Each floor is ${HOUSE_LIMITS.minCells} to ${HOUSE_LIMITS.maxCells} squares across and deep.`;
    }
  }
  return null;
}

export function boxesOverlap(a: RoomBox, b: RoomBox): boolean {
  return a.floor === b.floor && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Why a room can't go in `box`, or null when it fits. `others` are the other
 * placed rooms (the room itself left out). Same rules and words as the database.
 */
export function placementProblem(shape: HouseShape, box: RoomBox, others: RoomBox[]): string | null {
  const whole = [box.floor, box.x, box.y, box.w, box.h].every(Number.isInteger);
  if (!whole || box.w < 1 || box.h < 1 || box.x < 0 || box.y < 0 || box.floor < 1) return "That room would be outside the house.";
  if (box.floor > shape.floors || box.x + box.w > shape.cols || box.y + box.h > shape.rows) return "That room would be outside the house.";
  if (others.some((o) => boxesOverlap(box, o))) return "That spot overlaps another room.";
  return null;
}

/** The smallest shape that still holds every placed room. */
export function smallestShapeFor(boxes: RoomBox[]): Pick<HouseShape, "floors" | "cols" | "rows"> {
  return {
    floors: Math.max(1, ...boxes.map((b) => b.floor)),
    cols: Math.max(HOUSE_LIMITS.minCells, ...boxes.map((b) => b.x + b.w)),
    rows: Math.max(HOUSE_LIMITS.minCells, ...boxes.map((b) => b.y + b.h)),
  };
}

/**
 * The first open spot on a floor for a w × h room, scanning row by row, or
 * null when the floor is full. Lets "Add room" put it somewhere sensible.
 */
export function firstOpenSpot(shape: HouseShape, floor: number, w: number, h: number, placed: RoomBox[]): RoomBox | null {
  for (let y = 0; y + h <= shape.rows; y += 1) {
    for (let x = 0; x + w <= shape.cols; x += 1) {
      const box = { floor, x, y, w, h };
      if (!placementProblem(shape, box, placed)) return box;
    }
  }
  return null;
}
