import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { createClient } from "@supabase/supabase-js";
import { createHousingRentCharges } from "@/lib/housing-rent";
import { resolveTimeZone, todayInZone } from "@/lib/datetime";
import { monthLabel } from "@/lib/housing-charges";

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase service credentials missing");
  return createClient(url, key);
}

/**
 * Auto-post this month's rent for orgs with recurring rent enabled, on each
 * assignment's due day in the chapter's time zone. Charges are keyed by
 * assignment + month, so a month posted from the Housing page is never doubled.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getServiceClient();
  const { data: orgs, error } = await supabase.from("organizations").select("*");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let orgsProcessed = 0;
  let chargesCreated = 0;

  for (const org of orgs ?? []) {
    const settings = (org.settings ?? {}) as Record<string, unknown>;
    const rentCfg = (settings.housing_rent ?? {}) as Record<string, unknown>;
    if (!rentCfg.recurring_enabled) continue;

    const today = todayInZone(resolveTimeZone((org as { timezone?: string | null }).timezone));
    const month = today.slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();

    const result = await createHousingRentCharges(supabase, String(org.id), {
      term: { start: `${month}-01`, end: `${month}-${String(lastDay).padStart(2, "0")}`, label: monthLabel(month) },
      filterDueDay: Number(today.slice(8, 10)),
    });

    if (result.created > 0 || result.skipped > 0) {
      orgsProcessed += 1;
      chargesCreated += result.created;
    }
  }

  return NextResponse.json({ orgsProcessed, chargesCreated, at: new Date().toISOString() });
}
