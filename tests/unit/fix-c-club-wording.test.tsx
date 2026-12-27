// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const org = vi.hoisted(() => ({ orgId: "org-1", orgType: "general_org", role: "president", userId: "u1", loading: false }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => org }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));
vi.mock("@/lib/supabase/client", () => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "order", "limit", "in", "or", "gte"]) q[m] = () => q;
  q.then = (done: (v: unknown) => void) => done({ data: [], error: null });
  q.maybeSingle = q.single = async () => ({ data: null, error: null });
  return { createClient: () => ({ from: () => q, auth: { getUser: async () => ({ data: { user: null } }) } }) };
});

import Membership from "@/app/(app)/club/membership/page";
import Interchapter from "@/app/(app)/interchapter/page";

const GREEK = /fraternit|sororit|greek|chapter|brother|sister|pledge|rush/i;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe.each(["general_org", "club_sports"])("a %s sees no fraternity wording", (orgType) => {
  it.each([["membership", Membership, /membership/i], ["shared events", Interchapter, /shared events/i]] as const)(
    "on %s", async (_name, Page, shown) => {
      org.orgType = orgType;
      vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
      const { container } = render(<Page />);
      await waitFor(() => expect(container.textContent).toMatch(shown));
      expect(container.textContent).not.toMatch(GREEK);
    });
});
