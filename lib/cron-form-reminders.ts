import { addDaysToKey } from "@/lib/datetime";

/** Days before a form's due date that send a reminder: a week, the day before, and the day itself. */
const DAYS_BEFORE_DUE = [7, 1, 0];
/** A form with no due date gets two, this many days after it was made. */
const DAYS_AFTER_CREATED = [3, 10];

/**
 * Whether a required form sends its reminder today. Every day is a YYYY-MM-DD
 * key in the chapter's time zone. A past-due form never does, so one form
 * sends a person three reminders at most, or two without a due date.
 */
export function remindsToday(form: { dueDate: string | null; createdDay: string | null }, today: string): boolean {
  if (form.dueDate) return DAYS_BEFORE_DUE.some((days) => addDaysToKey(today, days) === form.dueDate);
  return Boolean(form.createdDay) && DAYS_AFTER_CREATED.some((days) => addDaysToKey(form.createdDay!, days) === today);
}

/** The chapter's off switch: `form_reminders: false` in its settings. */
export function formRemindersOn(settings: unknown): boolean {
  return (settings as { form_reminders?: unknown } | null)?.form_reminders !== false;
}
