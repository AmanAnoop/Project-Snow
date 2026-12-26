"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  Calendar,
  CircleDollarSign,
  Home,
  LayoutGrid,
  Menu,
  MessageCircle,
  Plane,
  Shield,
  Trophy,
  Users,
} from "lucide-react";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { getProductId } from "@/lib/org-product";
import { CreateButton } from "@/components/layout/create-button";

interface BottomNavProps {
  orgType: string;
  /** Opens the full navigation drawer (everything not in the bar). */
  onMore: () => void;
  /** Shows the "+" Create item. Comes from the `short_menu` switch. */
  createOn?: boolean;
}

export function BottomNav({ orgType, onMore, createOn = false }: BottomNavProps) {
  const pathname = usePathname();
  const { count: unreadCount } = useUnreadNotifications();
  const product = getProductId(orgType);

  const homeHref =
    product === "sports" ? "/sports" : product === "club" ? "/club" : "/dashboard";

  const items =
    product === "sports"
      ? [
          { href: homeHref, label: "Home", icon: Home },
          { href: "/events", label: "Events", icon: Calendar },
          { href: "/travel", label: "Travel", icon: Plane },
          { href: "/waivers", label: "Waivers", icon: Shield },
          { href: "/tryouts", label: "Tryouts", icon: Trophy },
        ]
      : product === "club"
        ? [
            { href: homeHref, label: "Home", icon: Home },
            { href: "/roster", label: "Roster", icon: Users },
            { href: "/events", label: "Events", icon: Calendar },
            { href: "/club", label: "Club", icon: LayoutGrid },
          ]
        : [
            { href: homeHref, label: "Home", icon: Home },
            { href: "/events", label: "Events", icon: Calendar },
            { href: "/payments", label: "Dues", icon: CircleDollarSign },
            { href: "/chats", label: "Messages", icon: MessageCircle },
            { href: "/notifications", label: "Alerts", icon: Bell },
          ];

  return (
    <nav className="ds-bottom-nav" aria-label="Main navigation">
      {items.map((item, index) => {
        const Icon = item.icon;
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        const link = (
          <Link
            key={item.href}
            href={item.href}
            className="ds-bottom-nav-item"
            data-active={active ? "true" : "false"}
            aria-current={active ? "page" : undefined}
            aria-label={item.href === "/notifications" && unreadCount > 0 ? `Alerts, ${unreadCount} unread` : undefined}
            style={{ position: "relative" }}
          >
            <Icon size={20} strokeWidth={active ? 2 : 1.75} aria-hidden />
            {item.label}
            {item.href === "/notifications" && unreadCount > 0 && (
              <span className="ds-bottom-nav-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
            )}
          </Link>
        );
        // The "+" sits in the middle of the bar, after the first two items.
        if (createOn && index === 1) {
          return [link, <CreateButton key="create" orgType={orgType} variant="bar" />];
        }
        return link;
      })}
      <button
        type="button"
        onClick={onMore}
        className="ds-bottom-nav-item"
        data-active="false"
        style={{ position: "relative", background: "none", border: 0, cursor: "pointer", fontFamily: "inherit" }}
        aria-label="More"
      >
        <Menu size={20} strokeWidth={1.75} aria-hidden />
        More
      </button>
    </nav>
  );
}
