"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useOrg } from "@/hooks/use-org";
import { usePermissions } from "@/hooks/use-permissions";
import { createClient } from "@/lib/supabase/client";
import { fetchAllRows } from "@/lib/supabase/paging";
import { getProductId } from "@/lib/org-product";
import type { Permission } from "@/lib/permissions";
import { buildSidebarNavigation } from "@/lib/sidebar-navigation";
import { actionsFor, searchAll, type SearchKind, type SearchResult, type SearchSources } from "@/lib/sidebar-search";

interface ActionSearchProps {
  /** Only one copy on the page listens for "/" and Ctrl+K. */
  shortcuts?: boolean;
  orgType: string;
  hasGreekMembership: boolean;
  featureFlags: Record<string, boolean>;
}

const KIND_LABEL: Record<SearchKind, string> = { action: "Do", person: "Person", event: "Event", page: "Page" };

type Loaded = Pick<SearchSources, "people" | "events">;

/**
 * Search people, events and pages, and start actions such as "Remind unpaid
 * members". Shown only with `action_search` on. Opens with the button, or "/"
 * and Ctrl+K or Cmd+K from anywhere that isn't a text field. Give it a `key`
 * of the chapter's id so switching chapters starts it fresh.
 */
export function ActionSearch({ shortcuts = true, orgType, hasGreekMembership, featureFlags }: ActionSearchProps) {
  const router = useRouter();
  const { orgId } = useOrg();
  const { can, loading } = usePermissions();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [data, setData] = useState<Loaded | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);

  const sections = useMemo(
    () => buildSidebarNavigation(getProductId(orgType), { hasGreekMembership, featureFlags }),
    [orgType, hasGreekMembership, featureFlags],
  );

  // "/" and Ctrl+K or Cmd+K open search, unless someone is typing.
  useEffect(() => {
    if (!shortcuts) return;
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) {
        e.preventDefault();
        setActive(0);
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcuts]);

  // People and events load when search opens, through the person's own access.
  const load = useCallback(async () => {
    if (!orgId) return;
    setState("loading");
    try {
      const supabase = createClient();
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const [people, events] = await Promise.all([
        // Every member, past the database's per-read limit.
        fetchAllRows<{ id: string; full_name: string | null }>(() =>
          supabase.from("member_profiles").select("id, full_name").eq("org_id", orgId).in("membership_status", ["active", "new_member"]),
        ),
        supabase.from("events").select("id, title, starts_at").eq("org_id", orgId).gte("starts_at", since).neq("status", "cancelled").order("starts_at").limit(300),
      ]);
      if (people.error || events.error) {
        setState("failed");
        return;
      }
      setData({
        people: (people.data ?? []).map((p) => ({ id: String(p.id), name: String(p.full_name ?? "") })).filter((p) => p.name),
        events: (events.data ?? []).map((e) => ({
          id: String(e.id),
          title: String(e.title ?? ""),
          when: e.starts_at ? new Date(String(e.starts_at)).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null,
        })),
      });
      setState("ready");
    } catch {
      setState("failed");
    }
  }, [orgId]);

  useEffect(() => {
    if (open && state === "idle") void load();
  }, [open, state, load]);

  // While permissions load, act as a member: never show more than the person may open.
  const shown: SearchResult[] = useMemo(() => {
    const allowed = (permission: Permission) => !loading && can(permission);
    return query.trim()
      ? searchAll(query, { sections, people: data?.people ?? [], events: data?.events ?? [] }, allowed, featureFlags)
      : actionsFor(allowed, featureFlags);
  }, [query, sections, data, loading, can, featureFlags]);

  // Keep the highlighted result on the list.
  useEffect(() => {
    setActive((i) => Math.max(0, Math.min(i, shown.length - 1)));
  }, [shown.length]);

  const waiting = query.trim() !== "" && state === "loading";
  const announce = !open
    ? ""
    : state === "failed"
      ? "Couldn't load people and events. Pages and actions still work."
      : waiting && shown.length === 0
        ? "Loading people and events…"
        : query.trim() && shown.length === 0
          ? `Nothing found for ${query.trim()}.`
          : query.trim()
            ? `${shown.length} ${shown.length === 1 ? "result" : "results"}`
            : "";

  function close() {
    setOpen(false);
    setQuery("");
    setActive(0);
  }

  function go(result: SearchResult | undefined) {
    if (!result) return;
    close();
    router.push(result.href);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setActive(0);
          setOpen(true);
        }}
        className="flex min-h-11 w-full items-center gap-2 rounded-control border border-border px-3 text-sm text-muted transition-colors duration-fast hover:bg-bg-subtle"
        aria-haspopup="dialog"
        aria-keyshortcuts="/ Control+K Meta+K"
      >
        <Search size={15} aria-hidden />
        <span className="flex-1 text-left">Search</span>
        <kbd className="hidden rounded border border-border px-1.5 text-[11px] text-tertiary lg:inline">/</kbd>
      </button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent
          maxWidth="560px"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            input.current?.focus();
          }}
        >
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">Find people, events and pages, or start something.</DialogDescription>
          <div className="flex flex-col gap-2 p-4 pr-14">
            <input
              ref={input}
              type="search"
              role="combobox"
              aria-expanded={shown.length > 0}
              aria-controls={listId}
              aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
              aria-label="Search people, events, pages and actions"
              placeholder="Search people, events, pages, or type remind…"
              className="ds-input min-h-11 w-full"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((i) => Math.max(0, Math.min(i + 1, shown.length - 1)));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  go(shown[active]);
                }
              }}
            />
          </div>
          {/* Always present, so screen readers hear each change. */}
          <p role="status" aria-live="polite" className="sr-only">{announce}</p>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            {!query.trim() && <p className="px-2 pb-1 text-xs font-medium text-tertiary">Things you can do</p>}
            <ul id={listId} role="listbox" aria-label="Results" className="m-0 list-none p-0">
              {shown.map((result, index) => (
                <li
                  key={result.id}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => go(result)}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-2 py-2 ${index === active ? "bg-bg-subtle" : ""}`}
                >
                  <span className="w-14 shrink-0 text-xs text-tertiary">{KIND_LABEL[result.kind]}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-foreground">{result.label}</span>
                    {result.detail && <span className="block truncate text-xs text-muted">{result.detail}</span>}
                  </span>
                </li>
              ))}
            </ul>
            {waiting && (
              <div aria-hidden className="flex flex-col gap-2 px-2 pt-2">
                <div className="h-4 w-2/3 animate-pulse rounded bg-bg-subtle" />
                <div className="h-4 w-1/2 animate-pulse rounded bg-bg-subtle" />
              </div>
            )}
            {query.trim() && shown.length === 0 && !waiting && (
              <p className="px-2 py-3 text-sm text-muted">Nothing found for &ldquo;{query.trim()}&rdquo;.</p>
            )}
            {state === "failed" && (
              <div className="flex items-center gap-3 px-2 pt-2 text-xs text-muted">
                <span className="flex-1">Couldn&apos;t load people and events. Pages and actions still work.</span>
                <button type="button" onClick={() => void load()} className="min-h-11 px-2 font-medium text-foreground underline">
                  Try again
                </button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
