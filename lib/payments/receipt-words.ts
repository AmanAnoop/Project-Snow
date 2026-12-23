const METHODS: Record<string, string> = {
  card: "Card or bank", stripe: "Card or bank", cash: "Cash", check: "Check", venmo: "Venmo", zelle: "Zelle", other: "Other", waived: "Waived",
};

export function methodName(method: string | null | undefined): string {
  return METHODS[method ?? ""] ?? "Other";
}

export function receiptStatus(kind: string, status: string): { label: string; color: "green" | "yellow" | "red" | "gray" } {
  if (status === "processing") return { label: "Processing", color: "yellow" };
  if (status === "failed") return { label: "Did not go through", color: "red" };
  if (status === "disputed") return { label: "Disputed", color: "red" };
  return kind === "refund" ? { label: "Refunded", color: "gray" } : { label: "Paid", color: "green" };
}
