"use client";

import { Dialog, SheetContent } from "@/components/ui/dialog";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/layout/sidebar";
import { BottomNav } from "@/components/layout/bottom-nav";
import { ServiceWorkerRegister } from "@/components/layout/service-worker-register";
import { TimeZoneSync } from "@/components/layout/time-zone-sync";
import { ImpersonationBanner } from "@/components/layout/impersonation-banner";
import { ProductRouteGuard } from "@/components/layout/product-route-guard";
import { PlatformRouteGuard } from "@/components/layout/platform-route-guard";
import { OrgSuspensionGuard } from "@/components/layout/org-suspension-guard";
import { OrgThemeProvider } from "@/components/theme/org-theme-provider";
import { ActiveOrgProvider, type ActiveOrgSnapshot } from "@/components/providers/active-org-provider";
import { userHasGreekOrg } from "@/lib/org-product";
import { CreateAccessProvider } from "@/components/layout/create-button";
import { PageGroupTabs } from "@/components/layout/page-group-tabs";
import type { Organization, Profile } from "@/types";

interface AppShellProps {
  org: Organization | null;
  orgs: Organization[];
  profile: Profile | null;
  activeOrg?: ActiveOrgSnapshot | null;
  impersonating?: boolean;
  impersonateOrgName?: string;
  orgSuspended?: boolean;
  featureFlags?: Record<string, boolean>;
  children: React.ReactNode;
}

export function AppShell({
  org,
  orgs,
  profile,
  activeOrg,
  impersonating,
  impersonateOrgName,
  orgSuspended = false,
  featureFlags = {},
  children,
}: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const pathname = usePathname();
  // Choosing a destination in the phone drawer closes it.
  useEffect(() => { setSidebarOpen(false); }, [pathname]);
  // The drawer is phone-only. If the window grows to desktop width while it is
  // open, close it so its backdrop doesn't stay over the page.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = () => { if (mq.matches) setSidebarOpen(false); };
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const hasGreekMembership = userHasGreekOrg(orgs);
  const orgType = org?.type ?? "general_org";
  // The Create button sits in the bar and the sidebar, so the chapter context
  // wraps the whole shell and its permissions are looked up once.
  const withCreate = (node: React.ReactNode) =>
    featureFlags.short_menu === true ? (
      <CreateAccessProvider orgType={orgType} featureFlags={featureFlags}>{node}</CreateAccessProvider>
    ) : node;

  return (
    <ActiveOrgProvider initial={activeOrg ?? null}>
    {withCreate(
    <div className="ds-app">
      <OrgThemeProvider org={org} />
      <ServiceWorkerRegister />
      <TimeZoneSync />

      <div className="hidden lg:flex flex-shrink-0 fixed left-0 top-0 bottom-0 z-30">
        <Sidebar
          org={org}
          orgs={orgs}
          profile={profile}
          orgType={org?.type ?? "general_org"}
          featureFlags={featureFlags}
        />
      </div>

      {/* Phone navigation drawer: focus-trapped, closes on Escape or outside tap. */}
      <Dialog open={sidebarOpen} onOpenChange={setSidebarOpen}>
        <SheetContent label="Navigation" className="lg:hidden">
          <Sidebar
            org={org}
            orgs={orgs}
            profile={profile}
            orgType={org?.type ?? "general_org"}
            featureFlags={featureFlags}
            onClose={() => setSidebarOpen(false)}
            mobile
          />
        </SheetContent>
      </Dialog>

      <div className="ds-main">
        <div className="ds-main-inner">
          {impersonating && impersonateOrgName && (
            <ImpersonationBanner orgName={impersonateOrgName} />
          )}
          <OrgSuspensionGuard suspended={orgSuspended}>
            <PlatformRouteGuard
              orgType={org?.type ?? "general_org"}
              featureFlags={featureFlags}
            >
              <ProductRouteGuard
                orgType={org?.type ?? "general_org"}
                hasGreekMembership={hasGreekMembership}
              >
                {featureFlags.short_menu === true && (
                  <PageGroupTabs orgType={orgType} hasGreekMembership={hasGreekMembership} featureFlags={featureFlags} />
                )}
                {children}
              </ProductRouteGuard>
            </PlatformRouteGuard>
          </OrgSuspensionGuard>
        </div>
      </div>

      <BottomNav orgType={orgType} onMore={() => setSidebarOpen(true)} createOn={featureFlags.short_menu === true} />
    </div>,
    )}
    </ActiveOrgProvider>
  );
}
