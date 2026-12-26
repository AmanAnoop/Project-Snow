"use client";

import { Avatar, Input, QuickSheet, type QuickStep } from "@/components/ui";

/**
 * "Add a member" in one sheet (#280): their email (and a phone to text the
 * link when texting is set up), then a last look before the invite goes out.
 * They always join as a member; seats come from an officer invite.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface AddMemberValues {
  email: string;
  phone: string;
}

const EMPTY: AddMemberValues = { email: "", phone: "" };

export interface AddMemberSheetProps {
  open: boolean;
  onClose: () => void;
  orgId: string;
  /** "player" on a team, "general_member" everywhere else. */
  role: "player" | "general_member";
  /** True when texting is set up for the chapter. */
  canText: boolean;
  /** Called with the server's sentence once the invite is out. */
  onInvited: (message: string) => void;
}

export function AddMemberSheet({ open, onClose, orgId, role, canText, onInvited }: AddMemberSheetProps) {
  const memberWord = role === "player" ? "player" : "member";
  const steps: QuickStep<AddMemberValues>[] = [
    {
      id: "who",
      question: "What's their email?",
      help: canText ? "Add a phone number too if you want them to get the link by text." : "They'll get a link to join by email.",
      content: ({ values, set }) => (
        <div className="space-y-3">
          <Input
            label="Email"
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="name@school.edu"
            value={values.email}
            onChange={(e) => set({ email: e.target.value })}
          />
          {canText && (
            <Input
              label="Phone (optional)"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              placeholder="(555) 000-0000"
              value={values.phone}
              onChange={(e) => set({ phone: e.target.value })}
            />
          )}
        </div>
      ),
      check: (v) => (EMAIL_RE.test(v.email.trim()) ? undefined : "Enter an email like name@school.edu."),
    },
    {
      id: "review",
      question: "Send the invite?",
      content: ({ values }) => {
        const email = values.email.trim().toLowerCase();
        const phone = canText ? values.phone.trim() : "";
        return (
          <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-control border border-border p-3">
              <Avatar name={email} size="md" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{email}</p>
                {phone && <p className="truncate text-xs text-muted">Text to {phone}</p>}
              </div>
            </div>
            <p className="text-[13px] text-muted">
              We&apos;ll send 1 person an email{phone ? " and a text" : ""} with a link to join. They join as a {memberWord}. To give someone a seat, invite them from Settings.
            </p>
          </div>
        );
      },
    },
  ];

  async function submit(values: AddMemberValues): Promise<string | undefined> {
    const phone = canText ? values.phone.trim() : "";
    let res: Response;
    try {
      res = await fetch("/api/members/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgId,
          email: values.email.trim().toLowerCase(),
          phone: phone || undefined,
          role,
          sendSms: Boolean(phone),
        }),
      });
    } catch {
      return "Couldn't reach the server. Check your connection and try again.";
    }
    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean; message?: string; error?: string; results?: Array<{ error?: string }>;
    };
    if (!res.ok) return data.error ?? "The invite didn't go out. Try again.";
    if (!data.success) {
      const why = data.results?.[0]?.error;
      if (!why || /already on the roster/i.test(why)) return "That email is already on the roster, so no invite was sent.";
      return `${why}. No invite was sent.`;
    }
    onInvited(data.message ?? "Invite sent");
    return undefined;
  }

  return (
    <QuickSheet
      open={open}
      onClose={onClose}
      title={role === "player" ? "Add a player" : "Add a member"}
      initial={EMPTY}
      steps={steps}
      submitLabel="Send invite"
      onSubmit={submit}
    />
  );
}
