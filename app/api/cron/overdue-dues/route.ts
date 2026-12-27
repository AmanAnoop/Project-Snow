import { cronJob } from "@/lib/cron-auth";
import { dispatchPushForNotification } from "@/lib/push-notifications";

export const GET = cronJob("overdue-dues", async (supabase) => {
  // One moment for the whole run; the database compares it with each chapter's own day.
  const now = new Date().toISOString();
  let markedOverdue = 0;
  let notified = 0;
  for (;;) {
    const { data, error } = await supabase.rpc("mark_overdue_charges", { p_now: now }).single();
    if (error) throw error;
    const batch = data as { marked: number; recipients: Array<{ userId: string }> };
    markedOverdue += batch.marked;
    notified += batch.recipients.length;
    for (const recipient of batch.recipients) {
      await dispatchPushForNotification(supabase, {
        userId: recipient.userId,
        title: "Payment overdue",
        type: "payment_reminder",
        link: "/payments",
      });
    }
    if (batch.marked < 200) break;
  }
  return { markedOverdue, notified, at: new Date().toISOString() };
});
