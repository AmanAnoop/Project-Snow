import { EntryShell } from "@/components/auth/entry-shell";

interface OnboardingShellProps {
  children: React.ReactNode;
  title: string;
  subtitle: string;
  footer?: React.ReactNode;
}

/** Frame for onboarding: same as sign-in, with setup wording. */
export function OnboardingShell({ children, title, subtitle, footer }: OnboardingShellProps) {
  return (
    <EntryShell
      headline="Set up your chapter."
      lead="Start a new chapter, or join yours with the invite code or link an officer sent you."
      title={title}
      subtitle={subtitle}
      footer={footer}
    >
      {children}
    </EntryShell>
  );
}
