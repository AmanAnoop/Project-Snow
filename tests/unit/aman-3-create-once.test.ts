import { beforeEach, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, signInAs } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient(db, "user"), createServiceClient: async () => fakeClient(db, "service") }));
const told = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/notifications", () => ({ createNotification: told }));
import { PATCH as editTask, POST as addTask } from "@/app/api/tasks/route";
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

const twins = () => db.tables.member_profiles.push(
  { id: "b1", org_id: ORG, user_id: "ub1", full_name: "Ben Cole", membership_status: "active" }, { id: "b2", org_id: ORG, user_id: "ub2", full_name: "Ben Stone", membership_status: "active" },
  { id: "b3", org_id: ORG, user_id: "ub3", full_name: "Ben Cole", membership_status: "active" }, { id: "n1", org_id: ORG, user_id: null, full_name: "Ben Cole", membership_status: "active" }, { id: "n2", org_id: ORG, user_id: null, full_name: "Ben Cole", membership_status: "active" });
const savedIds = () => (db.tables.task_assignees ?? []).map((a) => a.member_id);
it.each([["b2", "ub2"], ["b3", "ub3"], ["n2", null]])("two members with the same first name, or the same whole name: %s gets it", async (id, userId) => {
  twins();
  const res = await post(addTask, { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: [id] });
  expect([res.status, savedIds(), db.tables.tasks[0].assigned_to ?? null]).toEqual([201, [id], userId]);
  expect(told.mock.calls.length).toBe(userId ? 1 : 0);
});
it.each([["b1", "b2"], ["b1", "b3"], ["n1", "n2"], ["b1", "n1"]])("a retry that switches from %s to %s is told what was saved, and the same person again is fine", async (first, second) => {
  twins();
  const task = { orgId: ORG, clientKey: KEY, title: "Book the DJ" };
  await post(addTask, { ...task, assigneeMemberIds: [first] });
  told.mockClear();
  expect((await post(addTask, { ...task, assigneeMemberIds: [second] })).status).toBe(409);
  expect((await post(addTask, { ...task, assigneeMemberIds: [first] })).status).toBe(200);
  expect(savedIds()).toEqual([first]);
  expect(told).not.toHaveBeenCalled();
});
it("someone from another chapter, or nobody we know, is never assigned", async () => {
  db.tables.member_profiles.push({ id: "x1", org_id: "other-org", user_id: "ux", full_name: "Ben Cole" });
  for (const id of ["x1", "gone"]) expect((await post(addTask, { orgId: ORG, title: "Book the DJ", assigneeMemberIds: ["m2", id] })).status).toBe(400);
  expect(db.tables.tasks ?? []).toEqual([]);
});
it("adds nothing when the roster can't be read", async () => {
  db.failOn.add("member_profiles.select");
  expect((await post(addTask, { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["m2"] })).status).toBe(500);
  expect(db.tables.tasks ?? []).toEqual([]);
});
it("adds nothing and tells nobody when the people can't be saved, and the next try works", async () => {
  const task = { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["m2"] };
  db.failOn.add("task_assignees.insert");
  expect((await post(addTask, task)).status).toBe(500);
  expect([db.tables.tasks ?? [], told.mock.calls.length]).toEqual([[], 0]);
  db.failOn.clear();
  expect((await post(addTask, task)).status).toBe(201);
  expect(savedIds()).toEqual(["m2"]);
});
it("a retry isn't called the same when who it is for can't be read", async () => {
  const task = { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["m2"] };
  await post(addTask, task);
  db.failOn.add("task_assignees.select");
  expect((await post(addTask, task)).status).toBe(500);
});
it("changing who a task is for keeps the exact person", async () => {
  twins();
  await post(addTask, { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["b1"] });
  expect((await post(editTask, { id: KEY, assigneeMemberIds: ["b3"] })).status).toBe(200);
  expect([savedIds(), db.tables.tasks[0].assigned_to]).toEqual([["b3"], "ub3"]);
});
it("a change that fails leaves the task and the people who were on it", async () => {
  twins();
  await post(addTask, { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["b1", "b2"] });
  const before = structuredClone([db.tables.tasks, db.tables.task_assignees]);
  db.failOn.add("task_assignees.insert");
  for (const change of [{ assigneeMemberIds: ["b3"] }, { assigneeMemberIds: [] }, { assigneeNames: ["Ben Stone"] }, { title: "Book a band", assigneeMemberIds: ["b3"] }]) {
    expect((await post(editTask, { id: KEY, ...change })).status).toBe(500);
    expect([db.tables.tasks, db.tables.task_assignees]).toEqual(before);
  }
});
it("changing only the title leaves the people alone", async () => {
  await post(addTask, { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["m2"] });
  expect((await post(editTask, { id: KEY, title: "Book a band" })).status).toBe(200);
  expect([savedIds(), db.tables.tasks[0]]).toMatchObject([["m2"], { title: "Book a band", assignee_name: "Ben Cole", assigned_to: "u2" }]);
});
it("two overlapping tries are one task with its people, whichever lands first, and each person hears once", async () => {
  twins();
  const task = { orgId: ORG, clientKey: KEY, title: "Book the DJ", assigneeMemberIds: ["b1", "b3"] };
  const both = await Promise.all([post(addTask, task), post(addTask, task)]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
  expect([db.tables.tasks.length, savedIds()]).toEqual([1, ["b1", "b3"]]);
  expect(told).toHaveBeenCalledTimes(2);
  // The same key for someone else at the same moment never replaces or removes what was saved.
  const [ok, other] = await Promise.all([post(addTask, { ...task, clientKey: OTHER }), post(addTask, { ...task, clientKey: OTHER, assigneeMemberIds: ["b2"] })]);
  expect([ok.status, other.status].sort()).toEqual([201, 409]);
  expect(db.tables.tasks).toHaveLength(2);
  expect(db.writes.filter((w) => w.op === "delete")).toEqual([]);
});
