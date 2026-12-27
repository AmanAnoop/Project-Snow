import { beforeEach, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, signInAs } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient(db, "user"), createServiceClient: async () => fakeClient(db, "service") }));
const told = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/notifications", () => ({ createNotification: told }));
import { POST as addTask } from "@/app/api/tasks/route";
import { POST as startPoll } from "@/app/api/events/polls/route";

const KEY = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
const post = (route: (r: Request) => Promise<Response>, body: object) => route(new Request("https://t.test/api", { method: "POST", body: JSON.stringify(body) }));
beforeEach(() => {
  db = createFakeDb();
  signInAs(db, "president");
  db.unique = { tasks: ["id"], event_polls: ["id"] };
  db.tables.events = [{ id: "e1", org_id: ORG }];
  db.tables.member_profiles = [...(db.tables.member_profiles ?? []), { id: "m2", org_id: ORG, user_id: "u2", full_name: "Ben Cole", membership_status: "active" }];
  told.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("the same task sent twice is one task, and one notification", async () => {
  const task = { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["m2"], dueDate: null };
  expect((await post(addTask, task)).status).toBe(201);
  const again = await post(addTask, task);
  expect([again.status, (await again.json()).id]).toEqual([200, KEY]);
  expect(db.tables.tasks).toHaveLength(1);
  expect(told).toHaveBeenCalledTimes(1);
});
it("a second try finishes a task that stopped before its people were saved", async () => {
  db.tables.tasks = [{ id: KEY, org_id: ORG, created_by: db.userId, title: "Book the DJ", assignee_name: "Ben Cole", assigned_to: "u2" }];
  expect((await post(addTask, { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["m2"] })).status).toBe(201);
  expect(db.tables.tasks).toHaveLength(1);
  expect(db.tables.task_assignees).toHaveLength(1);
});
it("a key that belongs to someone else's task shows nothing of it", async () => {
  db.tables.tasks = [{ id: KEY, org_id: "other-org", created_by: "u9", title: "Private" }];
  const res = await post(addTask, { orgId: ORG, clientKey: KEY, title: "Mine" });
  expect(res.status).toBeGreaterThanOrEqual(400);
  expect(await res.text()).not.toContain("Private");
});
it("tasks without a key still work, each on its own", async () => {
  await post(addTask, { orgId: ORG, title: "One" });
  await post(addTask, { orgId: ORG, title: "One", clientKey: "not a key" });
  expect(db.tables.tasks).toHaveLength(2);
});
it("the same poll sent twice is one poll", async () => {
  const poll = { orgId: ORG, eventId: "e1", question: "Which theme?", options: ["Neon", "Beach"] };
  expect((await post(startPoll, { ...poll, clientKey: KEY })).status).toBe(201);
  expect((await post(startPoll, { ...poll, clientKey: KEY })).status).toBe(200);
  expect((await post(startPoll, { ...poll, clientKey: OTHER })).status).toBe(201);
  expect(db.tables.event_polls).toHaveLength(2);
});

it("a retry with another person is told what was saved, and nobody new is notified", async () => {
  db.tables.member_profiles.push({ id: "m3", org_id: ORG, user_id: "u3", full_name: "Cy Park", membership_status: "active" });
  const task = { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["m2"], dueDate: "2027-01-10" };
  await post(addTask, task);
  for (const change of [{ assigneeMemberIds: ["m3"] }, { assigneeMemberIds: ["m2", "m3"] }, { assigneeMemberIds: [] }, { dueDate: "2027-01-11" }, { title: "Book a band" }]) {
    const res = await post(addTask, { ...task, ...change });
    expect([change, res.status, await res.json()]).toEqual([change, 409, { error: expect.any(String), already: true, saved: { id: KEY, title: "Book the DJ", dueDate: "2027-01-10", who: ["Ben Cole"] } }]);
  }
  expect(db.tables.tasks).toHaveLength(1);
  expect(db.tables.task_assignees).toHaveLength(1);
  expect(told).toHaveBeenCalledTimes(1);
});
it("a try that stopped halfway isn't finished with someone else's name", async () => {
  db.tables.tasks = [{ id: KEY, org_id: ORG, created_by: db.userId, title: "Book the DJ", assignee_name: "Ana Reyes", assigned_to: "u1" }];
  expect((await post(addTask, { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["m2"] })).status).toBe(409);
  expect(db.tables.task_assignees ?? []).toEqual([]);
});
it("a retried poll with other choices, another question or another event is told what was saved", async () => {
  db.tables.events.push({ id: "e2", org_id: ORG });
  const poll = { orgId: ORG, eventId: "e1", question: "Which theme?", options: ["Neon", "Beach"], clientKey: KEY };
  await post(startPoll, poll);
  for (const change of [{ options: ["Neon", "Beach", "Disco"] }, { options: ["Beach", "Neon"] }, { question: "Which color?" }, { eventId: "e2" }]) {
    const res = await post(startPoll, { ...poll, ...change });
    expect([change, res.status, await res.json()]).toEqual([change, 409, { error: expect.any(String), already: true, saved: { id: KEY, eventId: "e1", question: "Which theme?", options: ["Neon", "Beach"] } }]);
  }
  expect(db.tables.event_polls).toHaveLength(1);
});
