import { formatDate } from "@/lib/utils";

export interface SignedForm {
  version: number | null;
  title: string;
  description: string | null;
  fields: Array<{ id: string; label: string; type: string }>;
  answers: Record<string, unknown>;
  submittedAt: string | null;
  /** False when a new signature was asked for since. */
  current: boolean;
}

function answerText(value: unknown): string {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return value === undefined || value === null || value === "" ? "Not answered" : String(value);
}

/** What someone signed, with the words and questions the form had then. */
export function SignedFormView({ signed, changedSince }: { signed: SignedForm; changedSince: boolean }) {
  return (
    <section aria-label="What you signed" className="space-y-3">
      <div>
        <p className="font-semibold">{signed.title}</p>
        <p className="text-xs text-muted-foreground">
          {signed.submittedAt ? `Signed ${formatDate(signed.submittedAt)}` : "Signed"}{changedSince ? ". The form has changed since; this is what you signed." : ""}
        </p>
        {signed.description && <p className="text-sm mt-1 whitespace-pre-wrap">{signed.description}</p>}
      </div>
      <dl className="space-y-2">
        {signed.fields.map((field) => {
          const value = signed.answers[field.id] ?? signed.answers[field.label];
          return (
            <div key={field.id}>
              <dt className="text-xs text-muted-foreground">{field.label}</dt>
              <dd className="m-0 text-sm">
                {field.type === "signature" && typeof value === "string" && value.startsWith("data:image/")
                  // eslint-disable-next-line @next/next/no-img-element -- a drawing kept with the answer, not a file
                  ? <img src={value} alt="Your signature" className="h-16 border border-border rounded bg-white" />
                  : answerText(value)}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
