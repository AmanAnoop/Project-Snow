import { ConfirmProvider } from "@/components/ui/confirm-dialog";

/** App-wide client providers. Auth is Supabase; no provider is needed for it. */
export function AppProviders({ children }: { children: React.ReactNode }) {
  return <ConfirmProvider>{children}</ConfirmProvider>;
}
