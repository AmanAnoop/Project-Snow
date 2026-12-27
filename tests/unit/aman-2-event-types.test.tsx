// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_TYPES, isEventType } from "@/lib/event-safety";
import { eventTemplatesForOrgType } from "@/lib/event-templates";
import { eventTypesForOrgType } from "@/lib/org-product";

const ORG_TYPES = ["fraternity", "sorority", "club_sports", "general_org", "university"];

describe("event types", () => {
  it("the app's list is the database's list", () => {
    const schema = readFileSync(join(process.cwd(), "supabase/migrations/001_schema.sql"), "utf8");
    const inDatabase = [.../CREATE TYPE event_type AS ENUM \(([^)]*)\)/.exec(schema)![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect([...EVENT_TYPES].sort()).toEqual(inDatabase.sort());
  });

  it.each(ORG_TYPES)("every choice and template for %s can be saved", (orgType) => {
    const types = eventTypesForOrgType(orgType).map((t) => t.value as string);
    expect(types.filter((type) => !isEventType(type))).toEqual([]);
    expect(new Set(types).size).toBe(types.length);
    const templates = eventTemplatesForOrgType(orgType);
    expect(templates.length).toBeGreaterThan(0);
    expect(templates.filter((t) => !isEventType(t.eventType)).map((t) => t.id)).toEqual([]);
  });

  it("no template is lost, because its type isn't offered", () => {
    expect(eventTemplatesForOrgType("general_org").map((t) => t.id)).toEqual(["club-meeting", "club-fundraiser", "club-social", "club-service", "club-retreat"]);
    expect(eventTemplatesForOrgType("club_sports")).toHaveLength(6);
    // A fraternity isn't offered the sisterhood template, nor a sorority the brotherhood one.
    expect(eventTemplatesForOrgType("fraternity")).toHaveLength(9);
    expect(eventTemplatesForOrgType("sorority")).toHaveLength(9);
  });
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: "org-1", orgType: "general_org", orgTimeZone: "America/Chicago", loading: false }) }));
vi.mock("@/components/events/fast-new-event", () => ({ FastNewEvent: () => <p>Fast form</p> }));
vi.mock("@/components/location/location-fields", () => ({ LocationFields: () => null }));
import NewEventPage from "@/app/(app)/events/new/page";

describe("/events/new when the switch check is slow", () => {
  let answer: (res: Response) => void;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((url: string) => url.startsWith("/api/events/fast")
      ? new Promise<Response>((resolve) => { answer = resolve; })
      : Promise.resolve(Response.json({}))));
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const fullForm = () => screen.queryByLabelText(/title/i);

  it("shows the full form after a short wait, and keeps it when the answer comes late", async () => {
    render(<NewEventPage />);
    await wait(2000);
    expect(fullForm()).toBeNull();
    await wait(600);
    expect(fullForm()).toBeTruthy();
    answer(Response.json({ enabled: true }));
    await wait(10);
    expect(fullForm()).toBeTruthy();
    expect(screen.queryByText("Fast form")).toBeNull();
  });

  it("shows the fast form when the answer is in time, and stays on it", async () => {
    render(<NewEventPage />);
    answer(Response.json({ enabled: true }));
    await wait(10);
    expect(screen.getByText("Fast form")).toBeTruthy();
    await wait(5000);
    expect(screen.getByText("Fast form")).toBeTruthy();
  });
});
