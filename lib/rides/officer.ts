import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { uuid } from "@/lib/api/org-route";
import { publicAppUrl } from "@/lib/supabase/public-config";
import { codeForEvent, hashRideSecret, tokenForLink } from "@/lib/rides/tokens";

/** What every officer route for one event needs. Whose chapter it is comes from the event. */
export const eventRoute = {
  params: z.object({ eventId: uuid }),
  permission: "manage_rides" as const,
  feature: "safe_rides" as const,
  resolveOrgId: async ({ supabase, params }: { supabase: SupabaseClient; params: { eventId: string } }) =>
    (await supabase.from("events").select("org_id").eq("id", params.eventId).maybeSingle()).data?.org_id as string | undefined,
};

const PAGE = { rider: "/ride", group: "/ride/group", driver: "/ride/driver" } as const;
export type RideLinkKind = keyof typeof PAGE;

/** The secret comes after the #, which phones never send. So it stays out of request logs and out of a chat's preview. */
export const rideLinkUrl = (kind: RideLinkKind, linkId: string) => publicAppUrl(`${PAGE[kind]}#${tokenForLink(linkId)}`);

interface BoardRow {
  code_version: number;
  code_hash: string | null;
  links: Array<{ id: string; kind: RideLinkKind; token_hash: string } & Record<string, unknown>>;
}

/** The board with each link and the code worked out again. One made with an older key is marked, because it no longer opens. */
export function withLinks<T extends BoardRow>(eventId: string, board: T) {
  const { code_hash, links, ...rest } = board;
  const code = codeForEvent(eventId, board.code_version);
  return {
    ...rest,
    code: code_hash === hashRideSecret(code) ? code : null,
    links: links.map(({ token_hash, ...link }) => ({ ...link, url: token_hash === hashRideSecret(tokenForLink(link.id)) ? rideLinkUrl(link.kind, link.id) : null })),
  };
}
