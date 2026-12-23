import type { SupabaseClient } from "@supabase/supabase-js";
import { geocodeAddress, getMapboxToken } from "@/lib/mapbox";
import { createPrivateFileLink } from "@/lib/supabase/private-files";

const VENUE_PRESETS: Record<string, string> = {
  ballroom: "https://images.unsplash.com/photo-1519167758481-83f550bb49b3?w=1200&h=400&fit=crop",
  formal: "https://images.unsplash.com/photo-1519167758481-83f550bb49b3?w=1200&h=400&fit=crop",
  tailgate: "https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=1200&h=400&fit=crop",
  stadium: "https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=1200&h=400&fit=crop",
  bar: "https://images.unsplash.com/photo-1572116469696-31de0f17cc34?w=1200&h=400&fit=crop",
  club: "https://images.unsplash.com/photo-1572116469696-31de0f17cc34?w=1200&h=400&fit=crop",
  beach: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1200&h=400&fit=crop",
  lake: "https://images.unsplash.com/photo-1439066615861-d1af74d74000?w=1200&h=400&fit=crop",
  house: "https://images.unsplash.com/photo-1568605114967-8130f3a36994?w=1200&h=400&fit=crop",
  chapter: "https://images.unsplash.com/photo-1568605114967-8130f3a36994?w=1200&h=400&fit=crop",
  park: "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=1200&h=400&fit=crop",
  philanthropy: "https://images.unsplash.com/photo-1469571486292-0ba58a3f068b?w=1200&h=400&fit=crop",
};

const FALLBACK_COVER =
  "https://images.unsplash.com/photo-1492684223066-81342ee5ff30?w=1200&h=400&fit=crop";

function presetForQuery(query: string): string | null {
  const lower = query.toLowerCase();
  for (const [key, url] of Object.entries(VENUE_PRESETS)) {
    if (lower.includes(key)) return url;
  }
  return null;
}

export interface CoverSuggestion {
  url: string;
  label: string;
  source: "preset" | "mapbox" | "fallback";
}

/** Suggest cover images from venue keywords or geocoded location (e.g. Austin skyline map). */
export async function suggestEventCovers(input: {
  venue?: string | null;
  address?: string | null;
  destination?: string | null;
}): Promise<{ suggestions: CoverSuggestion[]; query: string }> {
  const query = [input.venue, input.destination, input.address].filter(Boolean).join(", ").trim();
  if (!query) {
    return { suggestions: [], query: "" };
  }

  const suggestions: CoverSuggestion[] = [];

  const preset = presetForQuery(query);
  if (preset) {
    suggestions.push({ url: preset, label: "Venue style match", source: "preset" });
  }

  const place = await geocodeAddress(query);
  const token = getMapboxToken();
  if (place && token) {
    const staticUrl = `https://api.mapbox.com/styles/v1/mapbox/streets-v12/static/${place.lng},${place.lat},14,0/1200x400@2x?access_token=${token}`;
    suggestions.push({
      url: staticUrl,
      label: place.placeName,
      source: "mapbox",
    });
  }

  if (suggestions.length === 0) {
    suggestions.push({
      url: FALLBACK_COVER,
      label: "Generic event",
      source: "fallback",
    });
  }

  return { suggestions, query };
}

/** Pick the best cover URL for an event when none was uploaded. */
export async function resolveEventCoverUrl(input: {
  venue?: string | null;
  address?: string | null;
  destination?: string | null;
}): Promise<string | null> {
  const { suggestions } = await suggestEventCovers(input);
  return suggestions[0]?.url ?? null;
}

/*
 * Uploaded covers live in the private "photos" bucket under
 * event-covers/<orgId>/. The event saves an address in the app instead of a
 * storage link: /api/events/cover?path=... checks that the viewer is in the
 * chapter and answers with a short-lived link. Pages anyone can open (the
 * public event page, a recruit's invite) sign the one cover they show with the
 * server key. Outside images (venue presets, maps) are saved and shown as they are.
 */
export const EVENT_COVER_ROUTE = "/api/events/cover";
const COVER_FOLDER = "event-covers/";

/** The address to save on the event for an uploaded cover. */
export function eventCoverAddress(path: string): string {
  return `${EVENT_COVER_ROUTE}?path=${encodeURIComponent(path)}`;
}

/**
 * The path in the photos bucket that a saved cover points at: the address from
 * eventCoverAddress, an older public storage link, or a bare path. Null for an
 * outside image or anything outside event-covers/.
 */
export function eventCoverPath(stored: string | null | undefined): string | null {
  const value = stored?.trim() ?? "";
  if (!value) return null;
  let path: string | null = null;
  if (value.startsWith(`${EVENT_COVER_ROUTE}?`)) {
    path = new URLSearchParams(value.slice(EVENT_COVER_ROUTE.length + 1)).get("path");
  } else if (/^https?:\/\//i.test(value)) {
    try {
      const match = new URL(value).pathname.match(/^\/storage\/v1\/object\/(?:public|sign|authenticated)\/photos\/(.+)$/);
      path = match ? decodeURIComponent(match[1]) : null;
    } catch {
      path = null;
    }
  } else if (value.startsWith(COVER_FOLDER)) {
    path = value;
  }
  if (!path || !path.startsWith(COVER_FOLDER)) return null;
  if (/[\\\u0000-\u001f]/.test(path) || path.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return path;
}

/** The chapter folder a cover path belongs to. */
export function eventCoverOrgId(path: string): string | null {
  return path.split("/")[1] || null;
}

/** What an <img> should load for a saved cover, inside the app. */
export function eventCoverSrc(stored: string | null | undefined): string | null {
  const value = stored?.trim();
  if (!value) return null;
  const path = eventCoverPath(value);
  return path ? eventCoverAddress(path) : value;
}

/**
 * A cover for a page anyone can open (the public event page, a recruit's
 * invite). Pass the server-key client and the event's own chapter: only that
 * chapter's cover file is signed, never any other photo.
 */
export async function publicEventCoverUrl(
  service: SupabaseClient,
  stored: string | null | undefined,
  orgId: string,
): Promise<string | null> {
  const path = eventCoverPath(stored);
  if (!path) return stored?.trim().startsWith("https://") ? stored.trim() : null;
  const link = await createPrivateFileLink(service, {
    bucket: "photos",
    stored: path,
    owner: { orgId },
    canView: true,
    expiresInSeconds: 60 * 60,
  });
  return link.ok ? link.url : null;
}
