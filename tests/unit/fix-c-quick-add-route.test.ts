import { expect, it, vi } from "vitest";
import { createFakeDb, fakeClient } from "./02-fake-db";

const db = createFakeDb();
db.unique = { pnm_leads: ["id"] };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient(db, "user"), createServiceClient: async () => fakeClient(db, "service") }));
import { POST } from "@/app/api/pnm/route";

it("saves a retried quick add once, and answers with the recruit", async () => {
  const send = () => POST(new Request("https://t.test/api/pnm", { method: "POST", body: JSON.stringify({ orgId: "o1", fullName: "Sample", clientKey: "3f2b1c9e-6a4d-4c5b-9e8f-1a2b3c4d5e6f" }) }));
  expect((await send()).status).toBe(201);
  const again = await send();
  expect([again.status, (await again.json()).full_name]).toEqual([200, "Sample"]);
  expect(db.tables.pnm_leads).toHaveLength(1);
});
