"use client";

import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { Avatar, Badge, MemberIdentity, Table } from "@/components/ui";
import { cn, formatCurrency, getStatusColor } from "@/lib/utils";
import { ROLE_LABELS } from "@/lib/permissions";
import type { MemberProfile } from "@/types";

type MemberWithDues = MemberProfile & {
  dues_summary?: {
    amountDue: number;
    amountPaid: number;
    balance: number;
    overdue: boolean;
  } | null;
};

function statusLabel(status: string) {
  const text = status.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface MemberTableProps {
  members: MemberWithDues[];
  loading?: boolean;
  className?: string;
  showPayment?: boolean;
  showDuesDetail?: boolean;
  showInviteMeta?: boolean;
}

export function MemberTable({
  members,
  loading,
  className,
  showPayment = false,
  showDuesDetail = false,
  showInviteMeta = false,
}: MemberTableProps) {
  const router = useRouter();

  const columns = [
    {
      key: "name",
      header: "Member",
      mobilePrimary: true,
      render: (m: MemberWithDues) => (
        <MemberIdentity
          name={m.full_name}
          src={m.profile_photo_url}
          subtitle={showInviteMeta ? m.email : (m.preferred_name ?? undefined)}
          size="sm"
        />
      ),
    },
    {
      key: "class",
      header: "Class",
      render: (m: MemberWithDues) => (
        <span className="text-[13px] text-muted">{m.class_year ?? m.graduation_year ?? "—"}</span>
      ),
    },
    {
      key: "role",
      header: "Role",
      render: (m: MemberWithDues) => (
        <span className="text-[13px] text-muted">{(ROLE_LABELS as Record<string, string>)[m.role] ?? m.role}</span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (m: MemberWithDues) => (
        m.membership_status === "active" ? (
          <span className="text-[13px] text-muted">Active</span>
        ) : (
          <Badge label={statusLabel(m.membership_status)} color={getStatusColor(m.membership_status) as "green"} />
        )
      ),
    },
  ] as const;

  const paymentColumn = {
    key: "payment",
    header: "Payment",
    render: (m: MemberWithDues) => (
      <Badge label={m.payment_status === "current" ? "Paid" : "Owes"} color={m.payment_status === "current" ? "green" : "red"} />
    ),
  } as const;

  const duesDetailColumn = {
    key: "dues",
    header: "Dues",
    render: (m: MemberWithDues) => {
      const d = m.dues_summary;
      if (!d || d.balance <= 0) {
        return <span className="text-[13px] text-muted">Paid</span>;
      }
      return (
        <span className="inline-flex items-center gap-2">
          <span className="font-mono text-[13px] tabular-nums text-foreground">{formatCurrency(d.balance)}</span>
          <Badge label={d.overdue ? "Overdue" : "Due"} color={d.overdue ? "red" : "yellow"} />
        </span>
      );
    },
  } as const;

  const attendanceColumn = {
    key: "attendance",
    header: "Attendance",
    render: (m: MemberWithDues) => (
      <span className="font-mono text-[13px] tabular-nums text-muted">{m.attendance_rate}%</span>
    ),
  } as const;

  // Skip columns that would be empty or repeat another one.
  const hasClassYear = members.some((m) => m.class_year ?? m.graduation_year);
  const allColumns = [
    ...columns.filter((c) => c.key !== "class" || hasClassYear || loading),
    ...(showPayment && !showDuesDetail ? [paymentColumn] : []),
    ...(showDuesDetail ? [duesDetailColumn] : []),
    ...(showInviteMeta ? [] : [attendanceColumn]),
  ];

  return (
    <div className={cn(className)}>
      <Table<MemberWithDues & Record<string, unknown>>
        columns={allColumns}
        data={members as (MemberWithDues & Record<string, unknown>)[]}
        loading={loading}
        rowKey={(m) => m.id}
        onRowClick={showInviteMeta ? undefined : (m) => router.push(`/roster/${m.id}`)}
        emptyMessage="No members match your filters"
        mobileRow={(m) => {
          const d = m.dues_summary;
          const owes = showDuesDetail && d && d.balance > 0;
          const roleLabel = (ROLE_LABELS as Record<string, string>)[m.role] ?? m.role;
          const year = m.class_year ?? m.graduation_year;
          return (
            <>
              <Avatar name={m.full_name} src={m.profile_photo_url} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium leading-[22px] text-foreground">{m.full_name}</span>
                <span className="block truncate text-[13px] leading-[18px] text-muted">
                  {showInviteMeta ? m.email : [roleLabel, year].filter(Boolean).join(" · ")}
                </span>
              </span>
              {showInviteMeta ? (
                <Badge label="Invited" color="yellow" />
              ) : owes ? (
                <span className="flex-shrink-0 text-right">
                  <span className={cn("block text-[15px] font-medium", d.overdue ? "text-error" : "text-foreground")}>
                    {formatCurrency(d.balance)}
                  </span>
                  <span className="block text-[12px] text-muted">{d.overdue ? "overdue" : "due"}</span>
                </span>
              ) : m.membership_status !== "active" ? (
                <Badge label={statusLabel(m.membership_status)} color={getStatusColor(m.membership_status) as "green"} />
              ) : null}
              {!showInviteMeta && <ChevronRight size={16} aria-hidden className="flex-shrink-0 text-tertiary" />}
            </>
          );
        }}
      />
    </div>
  );
}
