import { cronJob, collectPages } from "@/lib/cron-auth";
import { createHousingRentCharges } from "@/lib/housing-rent";
import { resolveTimeZone, todayInZone } from "@/lib/datetime";
import { monthLabel } from "@/lib/housing-charges";

/**
 * Auto-post this month's rent for orgs with recurring rent enabled, on each
 * assignment's due day in the chapter's time zone. Charges are keyed by
 * assignment + month, so a month posted from the Housing page is never doubled.
 */
export const GET = cronJob("recurring-housing-rent", async (supabase) => {

  const orgs = await collectPages((first, last) => supabase.from("organizations").select("*").order("id").range(first, last));

  let orgsProcessed = 0;
  let chargesCreated = 0;
  let failures = 0;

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

    failures += result.failed;
    if (result.created > 0 || result.skipped > 0) {
      orgsProcessed += 1;
      chargesCreated += result.created;
    }
  }

  if (failures) throw new Error("Some rent charges could not be created");
  return { orgsProcessed, chargesCreated, at: new Date().toISOString() };
});
