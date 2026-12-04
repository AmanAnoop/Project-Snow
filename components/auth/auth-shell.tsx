import { EntryShell } from "@/components/auth/entry-shell";

interface AuthShellProps {
  children: React.ReactNode;
  title: string;
  subtitle: string;
  footer?: React.ReactNode;
}

/** Frame for sign-in, sign-up and password pages. */
export function AuthShell({ children, title, subtitle, footer }: AuthShellProps) {
  return (
    <EntryShell
      headline="Run your chapter in one place."
      lead="Members, dues, events and messages, without the group chat, the payment app and the spreadsheet."
      title={title}
      subtitle={subtitle}
      footer={footer}
    >
      {children}
    </EntryShell>
  );
}
