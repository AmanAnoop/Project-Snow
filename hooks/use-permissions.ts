"use client";

import { useEffect, useMemo, useState } from "react";
import { useOrg } from "@/hooks/use-org";
import type { Permission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/client";

const PERMISSIONS_CHANGED = "touseos:permissions-changed";

export function refreshPermissions() {
  window.dispatchEvent(new Event(PERMISSIONS_CHANGED));
}

export function usePermissions() {
  const { role, loading, orgId, userId } = useOrg();
  const supabase = useMemo(() => createClient(), []);
  const identity = orgId && userId && !loading ? orgId + ":" + userId : null;
  const [access, setAccess] = useState<{ identity: string; permissions: Set<Permission> } | null>(null);

  useEffect(() => {
    if (!identity || !orgId) return;
    const membershipIdentity = identity;
    let active = true;
    let version = 0;
    async function load() {
      const request = ++version;
      try {
        const { data, error } = await supabase.rpc("effective_permissions", { p_org_id: orgId });
        if (active && request === version) {
          setAccess({ identity: membershipIdentity, permissions: new Set(error ? [] : data ?? []) });
        }
      } catch {
        if (active && request === version) setAccess({ identity: membershipIdentity, permissions: new Set() });
      }
    }
    void load();
    const timer = window.setInterval(load, 60_000);
    window.addEventListener("focus", load);
    window.addEventListener(PERMISSIONS_CHANGED, load);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
      window.removeEventListener(PERMISSIONS_CHANGED, load);
    };
  }, [identity, orgId, supabase]);

  const can = (permission: Permission) => Boolean(identity && access?.identity === identity && access.permissions.has(permission));
  return {
    role,
    orgId,
    userId,
    loading: loading || Boolean(identity && access?.identity !== identity),
    can,
    isOfficer: can("manage_org_settings") || can("manage_payments") || can("manage_recruitment"),
  };
}
