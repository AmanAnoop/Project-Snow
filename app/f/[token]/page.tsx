"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import toast from "react-hot-toast";
import { Button, Card, Input, PageHeader } from "@/components/ui";
import { SignaturePad } from "@/components/forms/signature-pad";
import { formatInZone } from "@/lib/datetime";
import { MAX_EMAIL, MAX_NAME, missingRequired, visibleFields, type PublicFormField } from "@/lib/form-public";

interface FormTemplate {
  id: string;
  title: string;
  description: string | null;
  fields: PublicFormField[];
  due_date: string | null;
  /** Sent back with the answers, so they always belong to the words shown here. */
  revision?: string;
}

export default function PublicFormPage() {
  const params = useParams();
  const token = params.token as string;
  const [form, setForm] = useState<FormTemplate | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<"closed" | "missing" | "failed" | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/forms/share?token=${encodeURIComponent(token)}`);
      if (res.ok) setForm((await res.json()).form as FormTemplate);
      else setProblem(res.status === 410 ? "closed" : res.status === 404 || res.status === 400 ? "missing" : "failed");
    } catch {
      setProblem("failed");
    }
    setLoading(false);
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  async function submit() {
    if (!form || !name.trim()) {
      toast.error("Enter your name to submit");
      return;
    }
    const missing = missingRequired(form.fields, answers);
    if (missing.length > 0) {
      toast.error(`Complete required fields: ${missing.map((f) => f.label).join(", ")}`);
      return;
    }
    setSubmitting(true);
    let res: Response;
    try {
      res = await fetch("/api/forms/responses/public", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          formRevision: form.revision,
          submitterName: name,
          submitterEmail: email,
          responses: answers,
        }),
      });
    } catch {
      toast.error("Your answers weren't sent. Check your connection and try again.");
      return;
    } finally {
      setSubmitting(false);
    }
    if (res.status === 410) {
      setProblem("closed");
      return;
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string; changed?: boolean };
      toast.error(data.error ?? "Your answers weren't sent. Try again.");
      if (data.changed) {
        // Nothing stays ticked or signed: it was for other words.
        setAnswers({});
        await load();
      }
      return;
    }
    setSubmitted(true);
    toast.success("Form submitted — thank you!");
  }

  if (loading) {
    return <div className="p-8 text-center text-muted-foreground">Loading form…</div>;
  }

  if (problem === "closed") {
    return (
      <div className="max-w-lg mx-auto p-6">
        <Card className="text-center p-8">
          <p className="font-semibold text-lg">This form is closed</p>
          <p className="text-sm text-muted-foreground mt-2">It no longer takes answers. Ask the person who sent you the link if you still need to fill it out.</p>
        </Card>
      </div>
    );
  }

  if (problem === "failed") {
    return (
      <div className="max-w-lg mx-auto p-6">
        <Card className="text-center p-8 space-y-4">
          <p className="font-semibold text-lg">This form didn&apos;t load</p>
          <Button size="lg" onClick={load}>Try again</Button>
        </Card>
      </div>
    );
  }

  if (!form) {
    return <div className="p-8 text-center text-muted-foreground">This form link is invalid or has been removed.</div>;
  }

  if (submitted) {
    return (
      <div className="max-w-lg mx-auto p-6">
        <Card className="text-center p-8">
          <p className="font-semibold text-lg">Response recorded</p>
          <p className="text-sm text-muted-foreground mt-2">Thank you for completing {form.title}.</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto p-4 ds-page-stack">
      <PageHeader title={form.title} description={form.description ?? "Complete all required fields below."} />
      {form.due_date && (
        <p className="text-sm text-muted-foreground">Open through {formatInZone(form.due_date.slice(0, 10), "date")}</p>
      )}
      <Card className="space-y-4 p-4">
        <Input label="Your name *" maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} />
        <Input label="Email (optional)" type="email" maxLength={MAX_EMAIL} value={email} onChange={(e) => setEmail(e.target.value)} />
        {visibleFields(form.fields, answers).map((field) => (
          <div key={field.id} className="space-y-1.5">
            <label className="text-sm font-medium">
              {field.label}
              {field.required && <span className="text-red-500 ml-1">*</span>}
            </label>
            {field.type === "textarea" ? (
              <textarea
                className="w-full min-h-[80px] rounded-lg border border-border px-3 py-2 text-sm"
                value={String(answers[field.id] ?? "")}
                onChange={(e) => setAnswers({ ...answers, [field.id]: e.target.value })}
              />
            ) : field.type === "checkbox" ? (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={Boolean(answers[field.id])}
                  onChange={(e) => setAnswers({ ...answers, [field.id]: e.target.checked })}
                />
                I agree
              </label>
            ) : field.type === "signature" ? (
              <SignaturePad
                value={String(answers[field.id] ?? "")}
                onChange={(v) => setAnswers({ ...answers, [field.id]: v })}
              />
            ) : field.type === "select" ? (
              <select
                className="h-9 w-full rounded-lg border border-border px-3 text-sm"
                value={String(answers[field.id] ?? "")}
                onChange={(e) => setAnswers({ ...answers, [field.id]: e.target.value })}
              >
                <option value="">Select…</option>
                {field.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input
                type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
                className="h-9 w-full rounded-lg border border-border px-3 text-sm"
                placeholder={field.placeholder}
                value={String(answers[field.id] ?? "")}
                onChange={(e) => setAnswers({ ...answers, [field.id]: e.target.value })}
              />
            )}
          </div>
        ))}
        <Button size="lg" className="w-full" loading={submitting} onClick={submit}>Submit</Button>
      </Card>
    </div>
  );
}
