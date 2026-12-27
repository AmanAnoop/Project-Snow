import { expect, it } from "vitest";
import { PERMISSION_KEYS, ROLE_LABELS, type Permission, type RoleName } from "@/lib/permissions";
import type { FakeDb } from "./02-fake-db";

/** Who may use one route, written out by hand so a change in access fails a test. */
export interface RouteAccess {
  name: string;
  /** Every role that may use it. All others must be refused. */
  roles: readonly RoleName[];
  /** Any one of these, held through a seat, is enough. */
  seats: readonly Permission[];
  call: () => Promise<Response>;
  /** What a refused person gets. Default 403. */
  refused?: number;
  /** Every active member may use it, so seats don't matter. */
  anyMember?: boolean;
  /** Tables the route changes. Nothing may be written for a refused person. */
  writes?: readonly string[];
}

export const ORG = "11111111-1111-4111-8111-111111111111";
export const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
export const ALL_ROLES = Object.keys(ROLE_LABELS) as RoleName[];

export const request = (method: string, body?: object, query = "") =>
  new Request(`https://t.test/api/x${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

export function signInAs(db: FakeDb, role: string, status = "active", orgId = ORG, organizations?: object) {
  db.tables.org_members = [{ id: "m1", org_id: orgId, user_id: "u1", role, status, organizations }];
}

/** `reset` returns a fresh database with the rows the route needs, and nobody signed in to a chapter. */
export function checkRouteAccess(route: RouteAccess, reset: () => FakeDb, organizations?: object) {
  const refused = route.refused ?? 403;
  const expectRefused = async (db: FakeDb, status = refused) => {
    expect((await route.call()).status).toBe(status);
    expect(db.writes.map((w) => `${w.table}.${w.op}`)).toEqual([]);
  };

  it("lets in exactly the roles listed", async () => {
    const allowed: RoleName[] = [];
    for (const role of ALL_ROLES) {
      const db = reset();
      signInAs(db, role, "active", ORG, organizations);
      const res = await route.call();
      if (res.status < 400) {
        allowed.push(role);
        for (const table of route.writes ?? []) {
          expect(db.writes.some((w) => w.table === table), `${role} writes ${table}`).toBe(true);
        }
      } else {
        expect(res.status, role).toBe(refused);
        expect(db.writes, role).toEqual([]);
      }
    }
    expect(allowed.sort()).toEqual([...route.roles].sort());
  });

  it("lets in a plain member whose seat grants it, and no other seat", async () => {
    for (const permission of PERMISSION_KEYS) {
      const db = reset();
      signInAs(db, "parent", "active", ORG, organizations);
      db.seats = [permission];
      const { status } = await route.call();
      if (route.anyMember || route.seats.includes(permission)) expect(status, permission).toBeLessThan(400);
      else expect(status, permission).toBe(refused);
    }
  });

  it.each(["suspended", "removed", "pending_invite"])("refuses a %s president, with or without a seat", async (status) => {
    const db = reset();
    signInAs(db, "president", status, ORG, organizations);
    db.seats = [...route.seats];
    await expectRefused(db);
  });

  if (!route.anyMember) {
    it("refuses, and asks to try again, when access can't be checked", async () => {
      const db = reset();
      signInAs(db, "president", "active", ORG, organizations);
      db.failOn.add("rpc.has_permission");
      await expectRefused(db, 503);
    });
  }

  it("refuses a president of another chapter", async () => {
    const db = reset();
    signInAs(db, "president", "active", OTHER_ORG, organizations);
    await expectRefused(db);
  });

  it("refuses someone signed out", async () => {
    const db = reset();
    signInAs(db, "president", "active", ORG, organizations);
    db.userId = null;
    await expectRefused(db, 401);
  });
}
