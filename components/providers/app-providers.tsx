/** App-wide client providers. Auth is Supabase; no provider is needed for it. */
export function AppProviders({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
