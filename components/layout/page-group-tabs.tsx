"use client";

import Link from "next/link";
import { useMemo } from "react";
import { usePathname } from "next/navigation";
import { getProductId } from "@/lib/org-product";
import { buildSidebarNavigation } from "@/lib/sidebar-navigation";
import { groupTabsFor } from "@/lib/sidebar-short-menu";

interface PageGroupTabsProps {
  orgType: string;
  hasGreekMembership: boolean;
  featureFlags: Record<string, boolean>;
}

/**
 * Tabs across the top of related pages (Chats, Announcements, Feed), so the
 * short menu needs one link for them. Each tab is the page's own address.
 * Shown only with `short_menu` on.
 */
export function PageGroupTabs({ orgType, hasGreekMembership, featureFlags }: PageGroupTabsProps) {
  const pathname = usePathname();
  const product = getProductId(orgType);
  const sections = useMemo(
    () => buildSidebarNavigation(product, { hasGreekMembership, featureFlags }),
    [product, hasGreekMembership, featureFlags],
  );
  const tabs = groupTabsFor(pathname, sections);
  if (tabs.length === 0) return null;

  return (
    <nav aria-label="Related pages" className="-mx-1 mb-4 overflow-x-auto">
      <ul className="flex min-w-max gap-1 border-b border-border px-1">
        {tabs.map((tab) => (
          <li key={tab.href}>
            <Link
              href={tab.href}
              aria-current={tab.active ? "page" : undefined}
              className={`inline-flex min-h-11 items-center border-b-2 px-3 text-sm transition-colors ${tab.active ? "border-foreground font-medium text-foreground" : "border-transparent text-muted hover:text-foreground"}`}
            >
              {tab.tab}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
