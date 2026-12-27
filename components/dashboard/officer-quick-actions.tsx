"use client";

import Link from "next/link";
import {
  Calendar, DollarSign, HandHeart, Megaphone, Shield, UserPlus, Users,
} from "lucide-react";
import { getProductId } from "@/lib/org-product";

import { isDashboardOfficer } from "@/lib/dashboard-roles";

export function OfficerQuickActions({
  role,
  orgType,
}: {
  role: string;
  orgType: string;
}) {
  if (!isDashboardOfficer(role)) return null;

  const product = getProductId(orgType);

  const links = [
    { href: "/events/new", label: "New event", icon: <Calendar size={16} /> },
    { href: "/payments", label: "Payments", icon: <DollarSign size={16} /> },
    { href: "/comms", label: "Announce", icon: <Megaphone size={16} /> },
    { href: "/roster", label: "Roster", icon: <Users size={16} /> },
  ];

  if (product === "greek") {
    links.push({ href: "/risk", label: "Risk", icon: <Shield size={16} /> });
    links.push({ href: "/pnm", label: "Recruitment", icon: <UserPlus size={16} /> });
  }

  if (product === "sports") {
    links.push({ href: "/travel", label: "Travel", icon: <Calendar size={16} /> });
    links.push({ href: "/tryouts", label: "Tryouts", icon: <Users size={16} /> });
    links.push({ href: "/waivers", label: "Waivers", icon: <Shield size={16} /> });
  }

  if (product === "club") {
    links.push({ href: "/club/membership", label: "Membership", icon: <UserPlus size={16} /> });
    links.push({ href: "/club/service-hours", label: "Service hrs", icon: <HandHeart size={16} /> });
    links.push({ href: "/club/committees", label: "Committees", icon: <Users size={16} /> });
  }

  return (
    <nav aria-label="Shortcuts" className="flex flex-wrap gap-2">
      {links.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-border bg-card px-3 text-[13px] font-medium text-foreground no-underline hover:bg-bg-subtle"
        >
          <span aria-hidden className="text-muted">{item.icon}</span>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
