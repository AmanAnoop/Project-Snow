import { cronJob } from "@/lib/cron-auth";
import { pacificToday } from "@/lib/payment-checkout";
import { dispatchPushForNotification } from "@/lib/push-notifications";

export const GET = cronJob("overdue-dues", async (supabase) => {
  const today = pacificToday();
  let markedOverdue = 0;
  let notified = 0;
  for (;;) {
    const { data, error } = await supabase.rpc("mark_overdue_dues_batch", { p_today: today }).single();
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
