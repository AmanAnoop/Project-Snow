"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useOrg } from "@/hooks/use-org";
import { usePermissions } from "@/hooks/use-permissions";
import { createClient } from "@/lib/supabase/client";
import { getProductId } from "@/lib/org-product";
import { buildSidebarNavigation } from "@/lib/sidebar-navigation";
import { actionsFor, searchAll, type SearchKind, type SearchResult, type SearchSources } from "@/lib/sidebar-search";
import type { Permission } from "@/lib/permissions";

interface ActionSearchProps {
  /** Only one copy on the page listens for "/" and Ctrl+K. */
  shortcuts?: boolean;
  orgType: string;
  hasGreekMembership: boolean;
  featureFlags: Record<string, boolean>;
}

const KIND_LABEL: Record<SearchKind, string> = { action: "Do", person: "Person", event: "Event", page: "Page" };

/**
 * Search people, events and pages, and start actions such as "Remind unpaid
 * members". Shown only with `action_search` on. Opens with the button, or "/"
 * and Ctrl+K or Cmd+K from anywhere that isn't a text field.
 */
export function ActionSearch({ shortcuts = true, orgType, hasGreekMembership, featureFlags }: ActionSearchProps) {
  const router = useRouter();
  const { orgId } = useOrg();
  const { can, loading } = usePermissions();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [data, setData] = useState<Pick<SearchSources, "people" | "events"> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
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
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcuts]);

  // People and events load when search opens, through the person's own access.
  useEffect(() => {
    if (!open || !orgId || data) return;
    let current = true;
    const supabase = createClient();
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    Promise.all([
      supabase.from("member_profiles").select("id, full_name, membership_status").eq("org_id", orgId).in("membership_status", ["active", "new_member"]).order("full_name").limit(2000),
      supabase.from("events").select("id, title, starts_at").eq("org_id", orgId).gte("starts_at", since).neq("status", "cancelled").order("starts_at").limit(300),
    ])
      .then(([people, events]) => {
        if (!current) return;
        if (people.error || events.error) setLoadFailed(true);
        setData({
          people: (people.data ?? []).map((p) => ({ id: String(p.id), name: String(p.full_name ?? "") })).filter((p) => p.name),
          events: (events.data ?? []).map((e) => ({
            id: String(e.id),
            title: String(e.title ?? ""),
            when: e.starts_at ? new Date(String(e.starts_at)).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null,
          })),
        });
      })
      .catch(() => {
        if (current) {
          setLoadFailed(true);
          setData({ people: [], events: [] });
        }
      });
    return () => {
      current = false;
    };
  }, [open, orgId, data]);

  // While permissions load, act as a member: never show more than the person may open.
  const shown: SearchResult[] = useMemo(() => {
    const allowed = (permission: Permission) => !loading && can(permission);
    return query.trim()
      ? searchAll(query, { sections, people: data?.people ?? [], events: data?.events ?? [] }, allowed)
      : actionsFor(allowed);
  }, [query, sections, data, loading, can]);

  function go(result: SearchResult | undefined) {
    if (!result) return;
    setOpen(false);
    setQuery("");
    router.push(result.href);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-11 w-full items-center gap-2 rounded-control border border-border px-3 text-sm text-muted transition-colors duration-fast hover:bg-bg-subtle"
        aria-haspopup="dialog"
        aria-keyshortcuts="/ Control+K Meta+K"
      >
        <Search size={15} aria-hidden />
        <span className="flex-1 text-left">Search</span>
        <kbd className="hidden rounded border border-border px-1.5 text-[11px] text-tertiary lg:inline">/</kbd>
      </button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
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
                  setActive((i) => Math.min(i + 1, shown.length - 1));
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
            {query.trim() && shown.length === 0 && (
              <p role="status" className="px-2 py-3 text-sm text-muted">Nothing found for &ldquo;{query.trim()}&rdquo;.</p>
            )}
            {loadFailed && (
              <p role="status" className="px-2 pt-2 text-xs text-muted">Couldn&apos;t load people and events. Pages and actions still work.</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
