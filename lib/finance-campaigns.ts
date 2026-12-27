import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/paging";

export interface CampaignGiving {
  id: string;
  title: string;
  raised_amount: number | string | null;
  goal_amount: number | string | null;
  is_active: boolean | null;
}

/** What a chapter's campaigns have raised, card and cash gifts together, and the campaigns themselves. Reads every one, or throws. */
export async function loadCampaignGiving(supabase: SupabaseClient, orgId: string): Promise<{ raised: number; campaigns: CampaignGiving[] }> {
  const { data, error } = await fetchAllRows<CampaignGiving>(() =>
    supabase.from("philanthropy_campaigns").select("id, title, raised_amount, goal_amount, is_active").eq("org_id", orgId));
  if (error) throw error;
  const cents = data.reduce((sum, c) => sum + Math.round(Number(c.raised_amount ?? 0) * 100), 0);
  return { raised: cents / 100, campaigns: data };
}
