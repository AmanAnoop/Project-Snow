/**
 * Agent 05: a small in-memory stand-in for the Supabase client, enough for
 * notify() and the scheduled-message job. It applies the same uniqueness rule
 * as message_deliveries (dedupe_key + channel + person) and the two claim
 * functions, so "nobody gets it twice" is tested against the real logic.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

let seq = 0;
const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

function recipientKey(r: Row): string | null {
  return (r.user_id as string | null) ?? ((r.address as string | null)?.toLowerCase() ?? null);
}

export function createFakeSupabase(tables: Record<string, Row[]>) {
  const db: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(tables)) db[k] = v.map((r) => ({ ...r }));
  const table = (name: string) => (db[name] ??= []);

  function builder(name: string) {
    const filters: Filter[] = [];
    let mode: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    let payload: Row[] = [];
    let patch: Row = {};
    let upsertOpts: { ignoreDuplicates?: boolean } = {};
    let countHead = false;
    let limitN: number | null = null;
    let returnRows = false;
    let single: "one" | "maybe" | null = null;

    const run = () => {
      const rows = table(name);
      let out: Row[] = [];
      if (mode === "select") {
        out = rows.filter((r) => filters.every((f) => f(r)));
        if (limitN !== null) out = out.slice(0, limitN);
      } else if (mode === "insert") {
        for (const p of payload) {
          const row: Row = { id: newId(), created_at: new Date().toISOString(), ...p };
          rows.push(row);
          out.push(row);
        }
      } else if (mode === "upsert") {
        for (const p of payload) {
          const row: Row = { id: newId(), ...p };
          const dupe = name === "message_deliveries" && rows.some((r) =>
            r.dedupe_key === row.dedupe_key && r.channel === row.channel && recipientKey(r) === recipientKey(row));
          if (dupe) {
            if (upsertOpts.ignoreDuplicates) continue;
          }
          rows.push(row);
          out.push(row);
        }
      } else if (mode === "update") {
        for (const r of rows) if (filters.every((f) => f(r))) { Object.assign(r, patch); out.push(r); }
      } else if (mode === "delete") {
        db[name] = rows.filter((r) => !filters.every((f) => f(r)));
      }
      if (countHead) return { data: null, count: out.length, error: null };
      if (single) {
        if (single === "one" && out.length !== 1) return { data: null, error: { message: "not one row", code: "PGRST116" } };
        return { data: out[0] ?? null, error: null };
      }
      return { data: mode === "select" || returnRows ? out : null, error: null, count: out.length };
    };

    const b: Record<string, unknown> = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (mode !== "select") returnRows = true;
        if (opts?.head) countHead = true;
        return b;
      },
      insert(p: Row | Row[]) { mode = "insert"; payload = Array.isArray(p) ? p : [p]; return b; },
      upsert(p: Row | Row[], o?: { ignoreDuplicates?: boolean }) { mode = "upsert"; payload = Array.isArray(p) ? p : [p]; upsertOpts = o ?? {}; return b; },
      update(p: Row) { mode = "update"; patch = p; return b; },
      delete() { mode = "delete"; return b; },
      eq(c: string, v: unknown) { filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: unknown) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, v: unknown[]) { filters.push((r) => v.includes(r[c])); return b; },
      is(c: string, v: unknown) { filters.push((r) => (r[c] ?? null) === v); return b; },
      not(c: string, op: string, v: unknown) {
        if (op === "is") filters.push((r) => (r[c] ?? null) !== v);
        else if (op === "in") {
          const list = String(v).replace(/[()]/g, "").split(",");
          filters.push((r) => !list.includes(String(r[c])));
        }
        return b;
      },
      lte(c: string, v: string) { filters.push((r) => String(r[c]) <= v); return b; },
      lt(c: string, v: string) { filters.push((r) => String(r[c]) < v); return b; },
      gt(c: string, v: string) { filters.push((r) => String(r[c]) > v); return b; },
      order() { return b; },
      limit(n: number) { limitN = n; return b; },
      maybeSingle() { single = "maybe"; return Promise.resolve(run()); },
      single() { single = "one"; return Promise.resolve(run()); },
      then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
        return Promise.resolve(run()).then(resolve, reject);
      },
    };
    return b;
  }

  const client = {
    from: (name: string) => builder(name),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "claim_scheduled_message") {
        const msg = table("scheduled_messages").find((m) => m.id === args.p_id && m.status === "scheduled");
        if (msg) msg.status = "sending";
        return { data: Boolean(msg), error: null };
      }
      if (fn === "claim_message_deliveries") {
        const rows = table("message_deliveries")
          .filter((d) => d.scheduled_message_id === args.p_scheduled_message_id && d.status === "queued")
          .slice(0, Number(args.p_limit));
        for (const r of rows) { r.status = "sending"; r.updated_at = new Date().toISOString(); }
        return { data: rows.map((r) => ({ ...r })), error: null };
      }
      return { data: null, error: { message: `unknown function ${fn}`, code: "PGRST202" } };
    },
  };

  return { client: client as unknown as SupabaseClient, db };
}
