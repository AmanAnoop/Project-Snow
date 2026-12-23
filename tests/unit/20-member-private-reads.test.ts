import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MEMBER_PRIVATE_COLUMNS } from "@/lib/member-filters";

// Migration 218 takes six private columns of member_profiles away from
// signed-in people. A signed-in client that still asks for one of them, or for
// "*", gets "permission denied" for the whole request. This looks through the
// server and browser code for reads like that, so a new one fails here first.

const ROOT = process.cwd();

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function asksForPrivate(columns: string): boolean {
  const names = columns.split(",").map((c) => c.trim());
  return names.includes("*") || MEMBER_PRIVATE_COLUMNS.some((c) => names.includes(c));
}

/** Reads of private member columns that do not go through the service client. */
function privateReads(source: string): string[] {
  const found: string[] = [];

  // client.from("member_profiles") ... .select("...") in one statement
  const direct = /(\w+)\s*\.from\("member_profiles"\)((?:(?!\.from\()[^;])*?)\.select\(\s*(?:"([^"]*)"|\))/g;
  for (const [, client, , columns] of source.matchAll(direct)) {
    if (/service|admin/i.test(client)) continue;
    if (asksForPrivate(columns ?? "*")) found.push(`${client}: ${columns ?? "*"}`);
  }

  // another table's select that pulls member_profiles(...) in with it
  const embedded = /(\w+)\s*\.from\("(?!member_profiles")\w+"\)(?:(?!\.from\()[^;])*?\.select\(\s*"[^"]*?member_profiles(?:!\w+)?\(([^)]*)\)/g;
  for (const [, client, columns] of source.matchAll(embedded)) {
    if (/service|admin/i.test(client)) continue;
    if (asksForPrivate(columns)) found.push(`${client}: member_profiles(${columns})`);
  }
  return found;
}

describe("private member columns", () => {
  it("notices the reads it is meant to notice", () => {
    expect(privateReads('supabase.from("member_profiles").select("*").eq("id", id);')).toHaveLength(1);
    expect(privateReads('supabase\n  .from("member_profiles")\n  .select("phone, full_name");')).toHaveLength(1);
    expect(privateReads('supabase.from("payments").select("id, member_profiles(full_name, phone)");')).toHaveLength(1);
    expect(privateReads('service.from("member_profiles").select("phone");')).toHaveLength(0);
    expect(privateReads('supabase.from("member_profiles").select("id, full_name");')).toHaveLength(0);
  });

  it("are never read with a signed-in client", () => {
    const problems = ["app", "lib", "components", "hooks"]
      .flatMap(sourceFiles)
      .flatMap((file) => privateReads(readFileSync(join(ROOT, file), "utf8")).map((read) => `${file} -> ${read}`));
    // resolveAudienceMembers is given its client by the caller; every caller
    // passes the service client (lib/scheduled-comms.ts).
    expect(problems.filter((p) => !p.startsWith("lib/email.ts"))).toEqual([]);
  });
});
