"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  BellOff, MessageCircle, MoreHorizontal, Pin, Plus, Users,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  Avatar, Button, EmptyState, ErrorState, PageHeader, SearchInput, Skeleton,
} from "@/components/ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CreateRoomModal } from "@/components/chats/create-room-modal";
import { NewDmModal } from "@/components/chats/new-dm-modal";
import type { ChatRoomSummary } from "@/components/chats/types";
import { canModerateWith } from "@/lib/chat-access";
import { usePermissions } from "@/hooks/use-permissions";
import { useOpenFromLink } from "@/hooks/use-open-from-link";
import { timeAgo } from "@/lib/utils";
import type { MemberProfile } from "@/types";
import type { RoleName } from "@/lib/permissions";

interface ChatsPageClientProps {
  orgId: string;
  orgName: string;
  userId: string;
  role: RoleName;
}

export function ChatsPageClient({ orgId, userId }: ChatsPageClientProps) {
  const [rooms, setRooms] = useState<ChatRoomSummary[]>([]);
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [dmOpen, setDmOpen] = useState(false);

  const permissions = usePermissions();
  const canManage = !permissions.loading && canModerateWith(permissions.can);
  // The Create button links here with ?new=1 to write a message. Every member can.
  useOpenFromLink(true, () => setDmOpen(true));

  const loadRooms = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const res = await fetch(`/api/chats/rooms?org_id=${encodeURIComponent(orgId)}`);
      if (res.ok) setRooms(await res.json());
      else setLoadFailed(true);
    } catch {
      setLoadFailed(true);
    }
    setLoading(false);
  }, [orgId]);

  useEffect(() => {
    loadRooms();
    fetch(`/api/members?org_id=${encodeURIComponent(orgId)}&scope=roster`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setMembers);
  }, [orgId, loadRooms]);

  const filtered = rooms.filter((r) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return r.name.toLowerCase().includes(q)
      || r.last_message?.body.toLowerCase().includes(q);
  });

  async function togglePin(room: ChatRoomSummary) {
    const res = await fetch("/api/chats/rooms", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        roomId: room.id,
        pinnedToTop: !room.pinned_to_top,
      }),
    });
    if (!res.ok) {
      toast.error("Could not update pin");
      return;
    }
    loadRooms();
  }

  async function toggleMute(room: ChatRoomSummary) {
    const res = await fetch("/api/chats/rooms", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        roomId: room.id,
        muted: !room.muted,
      }),
    });
    if (!res.ok) {
      toast.error("Could not update mute");
      return;
    }
    loadRooms();
  }

  return (
    <div>
      <PageHeader
        title="Messages"
        action={(
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<MessageCircle size={14} />} onClick={() => setDmOpen(true)}>
              New message
            </Button>
            {canManage && (
              <Button size="sm" variant="secondary" icon={<Plus size={14} />} onClick={() => setCreateOpen(true)}>
                New group
              </Button>
            )}
          </div>
        )}
      />

      <div className="mb-4">
        <SearchInput value={query} onChange={setQuery} placeholder="Search chats" />
      </div>

      {loading ? (
        <div aria-busy="true" aria-label="Loading chats">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="flex min-h-[64px] items-center gap-3 border-b border-border py-2">
              <Skeleton className="h-10 w-10 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5" style={{ maxWidth: 160 }} />
                <Skeleton className="h-3" style={{ maxWidth: 240 }} />
              </div>
            </div>
          ))}
        </div>
      ) : loadFailed ? (
        <ErrorState title="Could not load your chats" description="Check your connection and try again." onRetry={loadRooms} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={query ? "No chats match that search" : "No conversations yet"}
          description={query ? undefined : canManage
            ? "Start a group chat for the chapter or message a member."
            : "Message a member, or wait for an officer to add you to a group."}
          action={query ? undefined : (
            <Button size="sm" variant="secondary" onClick={() => setDmOpen(true)}>Message someone</Button>
          )}
        />
      ) : (
        <ul className="m-0 list-none p-0">
          {filtered.map((room) => (
            <li key={room.id} className="flex items-stretch border-b border-border">
              <Link
                href={`/chats/${room.id}`}
                className="flex min-h-[64px] min-w-0 flex-1 items-center gap-3 py-2 text-inherit no-underline transition-colors duration-fast hover:bg-bg-subtle"
              >
                {room.room_type === "dm" ? (
                  <Avatar name={room.name} size="md" />
                ) : (
                  <span
                    aria-hidden
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                    style={{ background: room.accent_color ?? "var(--color-org-primary)", color: "var(--color-text-on-brand, #fff)" }}
                  >
                    <Users size={18} />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className={`truncate text-sm text-foreground ${room.unread_count > 0 ? "font-semibold" : "font-medium"}`}>
                      {room.name}
                    </span>
                    {room.pinned_to_top && <Pin size={12} aria-label="Pinned" className="shrink-0 text-muted" />}
                    {room.muted && <BellOff size={12} aria-label="Muted" className="shrink-0 text-muted" />}
                  </span>
                  <span className={`block truncate text-xs ${room.unread_count > 0 ? "text-foreground" : "text-muted"}`}>
                    {room.last_message
                      ? `${room.last_message.sender_name ? `${room.last_message.sender_name}: ` : ""}${room.last_message.body}`
                      : "No messages yet"}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {room.last_message?.created_at && (
                    <span className="text-[12px] text-muted">{timeAgo(room.last_message.created_at)}</span>
                  )}
                  {room.unread_count > 0 && (
                    <span
                      className="min-w-[20px] rounded-full px-1.5 text-center font-mono text-[11px] font-semibold leading-5"
                      style={{ background: "var(--color-org-primary)", color: "var(--color-text-on-brand, #fff)" }}
                      aria-label={`${room.unread_count} unread`}
                    >
                      {room.unread_count}
                    </span>
                  )}
                </span>
              </Link>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`Options for ${room.name}`}
                    className="flex w-11 shrink-0 items-center justify-center border-0 bg-transparent text-muted hover:bg-bg-subtle hover:text-foreground"
                  >
                    <MoreHorizontal size={16} aria-hidden />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onSelect={() => togglePin(room)}>
                    {room.pinned_to_top ? "Unpin" : "Pin to top"}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => toggleMute(room)}>
                    {room.muted ? "Unmute" : "Mute"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      <CreateRoomModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        orgId={orgId}
        members={members}
        onCreated={loadRooms}
      />
      <NewDmModal
        open={dmOpen}
        onClose={() => setDmOpen(false)}
        orgId={orgId}
        userId={userId}
        members={members}
      />
    </div>
  );
}
