"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { SIDEBAR_PREFS_UPDATED_EVENT } from "@/components/layout/sidebar-editor-panel";
import { getProductId } from "@/lib/org-product";
import { buildSidebarNavigation } from "@/lib/sidebar-navigation";
import { applySidebarPreferences, getProductSidebarPrefs, type SidebarProductPreferences } from "@/lib/sidebar-preferences";
import { groupTabsFor } from "@/lib/sidebar-short-menu";

interface PageGroupTabsProps {
  orgType: string;
  hasGreekMembership: boolean;
  featureFlags: Record<string, boolean>;
}

/**
 * Tabs across the top of related pages (Chats, Announcements, Feed), so the
 * short menu needs one link for them. Each tab is the page's own address, and
 * pages the person hid from their menu stay hidden here too. Shown only with
 * `short_menu` on.
 */
export function PageGroupTabs({ orgType, hasGreekMembership, featureFlags }: PageGroupTabsProps) {
  const pathname = usePathname();
  const product = getProductId(orgType);
  const [prefs, setPrefs] = useState<SidebarProductPreferences | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await fetch(`/api/account/sidebar?product=${encodeURIComponent(product)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (active) setPrefs(getProductSidebarPrefs(data.all ?? {}, product));
      } catch {
        /* Without saved choices, every page the chapter has is shown. */
      }
    }
    void load();
    window.addEventListener(SIDEBAR_PREFS_UPDATED_EVENT, load);
    return () => {
      active = false;
      window.removeEventListener(SIDEBAR_PREFS_UPDATED_EVENT, load);
    };
  }, [product]);

  const sections = useMemo(
    () => applySidebarPreferences(buildSidebarNavigation(product, { hasGreekMembership, featureFlags }), prefs, product),
    [product, hasGreekMembership, featureFlags, prefs],
  );
  const tabs = groupTabsFor(pathname, sections);
  if (tabs.length === 0) return null;

  return (
    <nav aria-label="Related pages" className="-mx-1 mb-4 overflow-x-auto print:hidden">
      <ul className="flex min-w-max gap-1 border-b border-border px-1">
        {tabs.map((tab) => (
          <li key={tab.href} className="-mb-px shrink-0">
            <Link
              href={tab.href}
              aria-current={tab.active ? "page" : undefined}
              className={`inline-flex min-h-11 items-center border-b-2 px-3 text-[13px] font-medium transition-colors duration-fast ${tab.active ? "border-foreground text-foreground" : "border-transparent text-muted hover:text-foreground"}`}
            >
              {tab.tab}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
