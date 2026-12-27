"use client";

import { Input, Textarea } from "@/components/ui";

export interface AboutYou {
  bio: string;
  major: string;
  graduationYear: string;
  /** As typed, separated by commas. */
  interests: string;
}

/** What goes into the profile row. */
export function aboutValues(form: AboutYou) {
  const year = Number(form.graduationYear);
  const interests: string[] = [];
  for (const word of form.interests.split(",").map((w) => w.trim()).filter(Boolean)) {
    if (!interests.some((i) => i.toLowerCase() === word.toLowerCase())) interests.push(word.slice(0, 40));
  }
  return {
    bio: form.bio.trim() || null,
    major: form.major.trim() || null,
    graduation_year: Number.isInteger(year) && year > 1900 && year < 2100 ? year : null,
    interests: interests.slice(0, 15),
  };
}

/** The saved row, back in the boxes. */
export function aboutFields(row: { bio?: unknown; major?: unknown; graduation_year?: unknown; interests?: unknown }): AboutYou {
  return {
    bio: String(row.bio ?? ""),
    major: String(row.major ?? ""),
    graduationYear: String(row.graduation_year ?? ""),
    interests: Array.isArray(row.interests) ? row.interests.join(", ") : "",
  };
}

export function GreekMatchAbout({ form, onChange }: { form: AboutYou; onChange: (updates: Partial<AboutYou>) => void }) {
  return (
    <div className="space-y-4">
      <Textarea label="About you" hint="Shown on your card." maxLength={500} value={form.bio} onChange={(e) => onChange({ bio: e.target.value })} />
      <div className="grid sm:grid-cols-2 gap-4">
        <Input label="Major" value={form.major} onChange={(e) => onChange({ major: e.target.value })} />
        <Input label="Graduation year" inputMode="numeric" maxLength={4} value={form.graduationYear} onChange={(e) => onChange({ graduationYear: e.target.value })} />
      </div>
      <Input label="Your interests" placeholder="Golf, chess, hiking" hint="Separate them with commas." value={form.interests} onChange={(e) => onChange({ interests: e.target.value })} />
    </div>
  );
}
