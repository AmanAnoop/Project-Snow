"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { Card, EmptyState, PageHeader, Skeleton } from "@/components/ui";
import { MyDecisions } from "@/components/standards/my-decisions";
import { createClient } from "@/lib/supabase/client";
import { useOrg } from "@/hooks/use-org";
import { formatCurrency, formatDate } from "@/lib/utils";

interface Row {
  id: string;
  kind: string;
  description: string;
  amount: number | null;
  hours: number | null;
  due_date: string | null;
  status: string;
}

/** A member's own standards obligations (RLS shows only theirs). */
export default function MyObligationsPage() {
  const { orgId } = useOrg();
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    if (!orgId) return;
    const supabase = createClient();
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return setRows([]);
      const { data: me } = await supabase.from("member_profiles").select("id").eq("org_id", orgId).eq("user_id", user.id).maybeSingle();
      if (!me) return setRows([]);
      const { data } = await supabase
        .from("sanction_obligations")
        .select("id, kind, description, amount, hours, due_date, status")
        .eq("member_id", me.id)
        .order("status")
        .order("due_date", { ascending: true, nullsFirst: false });
      setRows((data ?? []) as Row[]);
    });
  }, [orgId]);

  return (
    <div className="ds-page-stack max-w-2xl mx-auto">
      <PageHeader title="My obligations" description="What you need to complete. Fines are in your dues under Payments." />
      {orgId && <MyDecisions orgId={orgId} />}
      {rows === null ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing to complete" />
      ) : (
        <Card padding="none">
          <ul className="m-0 list-none divide-y divide-border p-0">
            {rows.map((o) => (
              <li key={o.id} className="flex items-start gap-3 px-4 py-3">
                {o.status === "open" ? <Circle size={16} className="mt-0.5 text-muted-foreground" aria-hidden /> : <CheckCircle2 size={16} className="mt-0.5 text-green-600" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-medium ${o.status === "open" ? "text-foreground" : "line-through text-muted-foreground"}`}>{o.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {[o.amount ? formatCurrency(Number(o.amount)) : null, o.hours ? `${o.hours} hours` : null, o.due_date ? `due ${formatDate(o.due_date)}` : null, o.status !== "open" ? o.status : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
