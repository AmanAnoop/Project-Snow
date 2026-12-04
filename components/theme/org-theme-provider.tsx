"use client";

import { useEffect } from "react";
import { pickReadableTextColor, visibleBrandColor } from "@/lib/color-utils";
import { getUniversityById } from "@/lib/university-colors";
import type { Organization } from "@/types";

function readSettings(org: Organization | null): { universityId?: string } {
  const s = org?.settings as Record<string, unknown> | undefined;
  if (!s) return {};
  return {
    universityId: typeof s.university_id === "string" ? s.university_id : undefined,
  };
}

// Page backgrounds of the two themes (see --color-bg in app/globals.css).
const LIGHT_BG = "#FCFCFB";
const DARK_BG = "#0C0C10";

/**
 * Injects org/school brand CSS variables. The chapter color is adjusted per
 * theme only when it would otherwise disappear against the page; globals.css
 * picks the right one for --color-org-primary.
 */
export function OrgThemeProvider({ org }: { org: Organization | null }) {
  useEffect(() => {
    const root = document.documentElement;
    const { universityId } = readSettings(org);
    const uni = getUniversityById(universityId);

    const orgPrimary = org?.primary_color?.trim() || "#500000";
    const orgAccent = org?.secondary_color?.trim() || "#FFFFFF";
    const schoolPrimary = uni?.primary ?? orgPrimary;
    const schoolAccent = uni?.secondary ?? "#C0A96B";

    const onLight = visibleBrandColor(orgPrimary, LIGHT_BG, 1.5);
    const onDark = visibleBrandColor(orgPrimary, DARK_BG, 2);
    root.style.setProperty("--org-brand", orgPrimary);
    root.style.setProperty("--org-fill-light", onLight);
    root.style.setProperty("--org-fill-dark", onDark);
    root.style.setProperty("--org-on-light", pickReadableTextColor(onLight));
    root.style.setProperty("--org-on-dark", pickReadableTextColor(onDark));
    root.style.setProperty("--color-org-accent", orgAccent);
    root.style.setProperty("--color-school-primary", schoolPrimary);
    root.style.setProperty("--color-school-accent", schoolAccent);
  }, [org]);

  return null;
}
