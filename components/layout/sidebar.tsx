"use client";

import Link from "next/link";
import { ActionSearch } from "@/components/layout/action-search";
import { CreateButton, useShellAccess } from "@/components/layout/create-button";
import { buildShortMenu, pageGroupFor } from "@/lib/sidebar-short-menu";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, LogOut, PanelLeft, Plus, Settings, X } from "lucide-react";
import toast from "react-hot-toast";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import type { Organization, Profile } from "@/types";
import { getProductId, productHomePath } from "@/lib/org-product";
import { userFacingProductName } from "@/lib/user-facing-product";
import { homePathForOrgType } from "@/lib/resolve-home";
import { buildSidebarNavigation } from "@/lib/sidebar-navigation";
import { SidebarNavLink } from "@/components/layout/sidebar-nav-link";
import { SidebarEditorModal } from "@/components/layout/sidebar-editor-modal";
import { pickReadableTextColor } from "@/lib/color-utils";
import {
  applySidebarPreferences,
  EMPTY_SIDEBAR_PRODUCT_PREFS,
  getProductSidebarPrefs,
  type SidebarProductPreferences,
} from "@/lib/sidebar-preferences";
import { SIDEBAR_PREFS_UPDATED_EVENT } from "@/components/layout/sidebar-editor-panel";
import { orgBrandMark } from "@/lib/org-brand-mark";

interface SidebarProps {
  org: Organization | null;
  orgs: Organization[];
  profile: Profile | null;
  orgType: string;
  featureFlags?: Record<string, boolean>;
  onClose?: () => void;
  mobile?: boolean;
}

export function Sidebar({ org, orgs, profile, orgType, featureFlags, onClose, mobile }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [switchingOrg, setSwitchingOrg] = useState(false);
  const [orgOpen, setOrgOpen] = useState(false);
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [universityAdmin, setUniversityAdmin] = useState(false);
  const [sidebarPrefs, setSidebarPrefs] = useState<SidebarProductPreferences | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const { count: unreadCount } = useUnreadNotifications();
  const supabase = createClient();

  const product = getProductId(orgType);
  const activeBrandMark = org ? orgBrandMark(org) : null;
  const hasGreekMembership = orgs.some(
    (o) => o.type === "fraternity" || o.type === "sorority",
  );

  const defaultSections = useMemo(
    () =>
      buildSidebarNavigation(product, {
        unreadCount,
        hasGreekMembership,
        platformAdmin,
        universityAdmin,
        featureFlags,
      }),
    [product, unreadCount, hasGreekMembership, platformAdmin, universityAdmin, featureFlags],
  );

  const sections = useMemo(
    () => applySidebarPreferences(defaultSections, sidebarPrefs, product),
    [defaultSections, sidebarPrefs, product],
  );

  // With `short_menu` on, the menu is built from this person's permissions.
  const shell = useShellAccess();
  const shortMenu = useMemo(
    () => (shell ? buildShortMenu(sections, product, shell.can, shell.loading) : null),
    [shell, sections, product],
  );

  // Primary navigation is deliberately short; the rest lives under "More".
  const longMenu = useMemo(() => {
    const home = product === "sports" ? "/sports" : product === "club" ? "/club" : "/dashboard";
    const order = [home, "/roster", "/events", "/payments", "/chats", "/notifications", "/tasks", "/pnm"];
    const labels: Record<string, string> = {
      [home]: "Home",
      "/roster": "Members",
      "/payments": "Dues",
      "/chats": "Messages",
      "/pnm": "Recruitment",
    };
    const all = sections.flatMap((section) => section.items);
    const primary = order
      .map((href) => all.find((item) => item.href === href))
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .map((item) => ({ ...item, label: labels[item.href] ?? item.label }));
    const primaryHrefs = new Set(primary.map((item) => item.href));
    const seen = new Set<string>();
    const rest = sections
      .map((section) => ({
        ...section,
        items: section.items.filter((item) => {
          if (primaryHrefs.has(item.href) || seen.has(item.href)) return false;
          seen.add(item.href);
          return true;
        }),
      }))
      .filter((section) => section.items.length > 0);
    return { primaryItems: primary, moreSections: rest };
  }, [sections, product]);
  const { primaryItems, moreSections } = shortMenu ?? longMenu;

  // isActive also lights a short-menu group link on any of its pages.
  const onMorePage = moreSections.some((section) => section.items.some((item) => isActive(item.href)));
  const [moreOpenPref, setMoreOpenPref] = useState(false);
  useEffect(() => {
    try {
      setMoreOpenPref(window.localStorage.getItem("touse.sidebar.more") === "1");
    } catch {
      /* storage unavailable */
    }
  }, []);
  const moreOpen = moreOpenPref || onMorePage;
  function toggleMore(next: boolean) {
    setMoreOpenPref(next);
    try {
      window.localStorage.setItem("touse.sidebar.more", next ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
  }

  const loadSidebarPrefs = useMemo(
    () => async () => {
      try {
        const res = await fetch(`/api/account/sidebar?product=${encodeURIComponent(product)}`);
        if (!res.ok) {
          setSidebarPrefs({ ...EMPTY_SIDEBAR_PRODUCT_PREFS });
          return;
        }
        const data = await res.json();
        setSidebarPrefs(getProductSidebarPrefs(data.all ?? {}, product));
      } catch {
        setSidebarPrefs({ ...EMPTY_SIDEBAR_PRODUCT_PREFS });
      }
    },
    [product],
  );

  useEffect(() => {
    fetch("/api/platform-admin/check")
      .then((r) => r.json())
      .then((d) => setPlatformAdmin(Boolean(d.ok)))
      .catch(() => setPlatformAdmin(false));
    // The university module is off by default; asking while it is off only
    // produces a 403 and a console error on every page.
    if (featureFlags?.university_admin === true) {
      fetch("/api/university-admin/check")
        .then((r) => r.json())
        .then((d) => setUniversityAdmin(Boolean(d.ok)))
        .catch(() => setUniversityAdmin(false));
    }
  }, [featureFlags?.university_admin]);

  useEffect(() => {
    loadSidebarPrefs();
  }, [loadSidebarPrefs]);

  useEffect(() => {
    function onPrefsUpdated(event: Event) {
      const detail = (event as CustomEvent<{ product?: string }>).detail;
      if (!detail?.product || detail.product === product) {
        loadSidebarPrefs();
      }
    }
    window.addEventListener(SIDEBAR_PREFS_UPDATED_EVENT, onPrefsUpdated);
    return () => window.removeEventListener(SIDEBAR_PREFS_UPDATED_EVENT, onPrefsUpdated);
  }, [product, loadSidebarPrefs]);

  async function switchOrg(target: Organization) {
    if (target.id === org?.id || switchingOrg) return;
    setSwitchingOrg(true);
    try {
      const res = await fetch("/api/org/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId: target.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Could not switch organization");
        return;
      }
      setOrgOpen(false);
      router.push(data.redirectTo ?? homePathForOrgType(target.type));
      router.refresh();
    } finally {
      setSwitchingOrg(false);
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
    router.push("/login");
  }

  function isActive(href: string) {
    if (pathname === href || pathname.startsWith(`${href}/`)) return true;
    // In the short menu one link stands for a group of pages, so it stays lit on any of them.
    if (!shortMenu) return false;
    return Boolean(pageGroupFor(pathname)?.pages.some((page) => page.href === href));
  }

  return (
    <aside className="ds-sidebar h-full">
      <div className="ds-sidebar-logo">
        <Link
          href={productHomePath(product)}
          className="flex items-center gap-3"
          style={{ gap: 12, textDecoration: "none", color: "var(--shell-text)" }}
        >
          <div
            className="ds-brand-mark flex items-center justify-center"
            style={{
              width: 32,
              height: 32,
              borderRadius: 6,
              fontSize: 11,
              fontWeight: 600,
            }}
          >
            {product === "sports" ? "SP" : product === "club" ? "CL" : "TO"}
          </div>
          <span style={{ fontSize: 14, fontWeight: 500 }}>{userFacingProductName(product)}</span>
        </Link>
        {mobile && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="ds-btn ds-btn-ghost ds-btn-icon"
            style={{ marginLeft: "auto", color: "var(--shell-muted)" }}
            aria-label="Close menu"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {org && (
        <div style={{ padding: "8px 12px", borderBottom: "1px solid var(--shell-line)" }}>
          <button
            type="button"
            onClick={() => setOrgOpen(!orgOpen)}
            className="w-full flex items-center gap-3 text-left"
            style={{
              gap: 12,
              padding: "8px",
              borderRadius: 6,
              background: "transparent",
              border: "none",
              cursor: "pointer",
              color: "var(--shell-text)",
            }}
          >
            <div
              className="ds-brand-mark"
              style={{
                width: 32,
                height: 32,
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: activeBrandMark?.fontSize ?? 11,
                fontWeight: 600,
                flexShrink: 0,
                lineHeight: 1,
              }}
            >
              {activeBrandMark?.label}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <p style={{ fontSize: 12, fontWeight: 500, margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {org.name}
              </p>
              <p style={{ fontSize: 11, margin: 0, opacity: 0.5 }}>{org.campus ?? userFacingProductName(product)}</p>
            </div>
            <ChevronDown
              size={14}
              style={{
                opacity: 0.5,
                transform: orgOpen ? "rotate(180deg)" : "none",
                transition: "transform 120ms ease",
              }}
            />
          </button>
          {orgOpen && (
            <div
              style={{
                marginTop: 8,
                borderRadius: 6,
                border: "1px solid var(--shell-line)",
                overflow: "hidden",
              }}
            >
              {orgs.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  disabled={switchingOrg}
                  onClick={() => switchOrg(o)}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 12px",
                    fontSize: 13,
                    background: o.id === org.id ? "var(--shell-active)" : "transparent",
                    border: "none",
                    color: "var(--shell-text)",
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 4,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: orgBrandMark(o).fontSize ?? 10,
                      fontWeight: 600,
                      lineHeight: 1,
                      background: o.primary_color ?? "var(--color-org-primary)",
                      color: pickReadableTextColor(o.primary_color ?? "#500000"),
                    }}
                  >
                    {orgBrandMark(o).label}
                  </span>
                  <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {o.name}
                  </span>
                </button>
              ))}
              <Link
                href="/onboarding/create-org"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 12px",
                  fontSize: 13,
                  color: "var(--shell-muted)",
                  textDecoration: "none",
                  borderTop: "1px solid var(--shell-line)",
                }}
              >
                <Plus size={14} />
                New organization
              </Link>
            </div>
          )}
        </div>
      )}

      {featureFlags?.short_menu === true && !mobile && (
        <div style={{ padding: "12px 12px 0" }}>
          <CreateButton variant="sidebar" />
        </div>
      )}

      {featureFlags?.action_search === true && (
        <div style={{ padding: "12px 12px 0" }}>
          <ActionSearch key={org?.id ?? "none"} shortcuts={!mobile} orgType={orgType} hasGreekMembership={hasGreekMembership} featureFlags={featureFlags} />
        </div>
      )}

      <nav className="scrollbar-hide flex-1 overflow-y-auto py-3" aria-label="Main">
        {/* The handful of screens used every day. */}
        <div>
          {primaryItems.map((item) => (
            <SidebarNavLink key={`primary-${item.href}`} item={item} active={isActive(item.href)} />
          ))}
        </div>

        {/* Everything else, one click away. Opens by itself when you are on one of its pages. */}
        {moreSections.length > 0 && (
          <div>
            <button
              type="button"
              className="ds-sidebar-more-toggle"
              aria-expanded={moreOpen}
              aria-controls="sidebar-more"
              onClick={() => toggleMore(!moreOpen)}
            >
              <span>More</span>
              <ChevronDown
                size={14}
                aria-hidden
                style={{ transform: moreOpen ? "rotate(180deg)" : "none", transition: "transform 120ms ease" }}
              />
            </button>
            {moreOpen && (
              <div id="sidebar-more">
                {moreSections.map((section) => (
                  <div key={section.id}>
                    <p className="ds-sidebar-section-label">{section.title}</p>
                    {section.items.map((item) => (
                      <SidebarNavLink
                        key={`${section.id}-${item.href}`}
                        item={item}
                        active={isActive(item.href)}
                      />
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </nav>

      <div className="ds-sidebar-footer">
        {profile && (
          <Link href="/profile" className="ds-sidebar-profile">
            <Avatar name={profile.full_name || "User"} src={profile.avatar_url} size="sm" variant="default" />
            <span className="truncate">{profile.full_name}</span>
          </Link>
        )}
        <div className="ds-sidebar-tools">
          <ThemeToggle variant="sidebar" />
          <button
            type="button"
            onClick={() => setEditorOpen(true)}
            className="ds-btn ds-btn-ghost ds-btn-icon"
            style={{ color: "var(--shell-muted)" }}
            aria-label="Customize sidebar"
            title="Customize sidebar"
          >
            <PanelLeft size={16} />
          </button>
          <Link
            href="/settings?tab=navigation"
            className="ds-btn ds-btn-ghost ds-btn-icon"
            style={{ color: "var(--shell-muted)" }}
            aria-label="Settings"
            title="Settings"
          >
            <Settings size={16} />
          </Link>
          <button
            type="button"
            onClick={signOut}
            className="ds-btn ds-btn-ghost ds-btn-icon"
            style={{ color: "var(--shell-muted)" }}
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut size={16} />
          </button>
        </div>
      </div>

      <SidebarEditorModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        product={product}
        unreadCount={unreadCount}
        hasGreekMembership={hasGreekMembership}
      />
    </aside>
  );
}
