"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  BellOff, MessageCircle, MoreHorizontal, Pin, Plus, Users,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  Button, EmptyState, PageHeader, SearchInput,
} from "@/components/ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CreateRoomModal } from "@/components/chats/create-room-modal";
import { NewDmModal } from "@/components/chats/new-dm-modal";
import type { ChatRoomSummary } from "@/components/chats/types";
import { canManageChats } from "@/lib/chat-access";
import { timeAgo } from "@/lib/utils";
import type { MemberProfile } from "@/types";
import type { RoleName } from "@/lib/permissions";

interface ChatsPageClientProps {
  orgId: string;
  orgName: string;
  userId: string;
  role: RoleName;
}

export function ChatsPageClient({ orgId, orgName, userId, role }: ChatsPageClientProps) {
  const [rooms, setRooms] = useState<ChatRoomSummary[]>([]);
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [dmOpen, setDmOpen] = useState(false);

  const canManage = canManageChats(role);

  const loadRooms = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/chats/rooms?org_id=${encodeURIComponent(orgId)}`);
    if (res.ok) setRooms(await res.json());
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
        description={`Group chats and direct messages for ${orgName}.`}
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
        <SearchInput value={query} onChange={setQuery} placeholder="Search chats…" />
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <div key={i} className="ds-skeleton h-20 rounded-xl" />)}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={query ? "No chats match your search" : "No conversations yet"}
          description={canManage
            ? "Start a group chat for your chapter or message a member directly."
            : "Message a member or wait for an officer to add you to a group."}
          action={(
            <div className="flex gap-2">
              <Button onClick={() => setDmOpen(true)}>Message someone</Button>
              {canManage && <Button variant="secondary" onClick={() => setCreateOpen(true)}>Create group</Button>}
            </div>
          )}
        />
      ) : (
        <ul className="m-0 list-none divide-y divide-[var(--ds-border)] overflow-hidden rounded-[10px] border border-[var(--ds-border)] bg-[var(--ds-surface)] p-0">
          {filtered.map((room) => (
            <li key={room.id} className="flex items-stretch">
              <Link
                href={`/chats/${room.id}`}
                className="flex min-h-[64px] min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-inherit no-underline hover:bg-[var(--ds-bg)]"
              >
                <span
                  aria-hidden
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                  style={{ background: room.accent_color ?? "var(--org-primary)", color: "var(--color-text-on-brand, #fff)" }}
                >
                  {room.room_type === "dm" ? <MessageCircle size={18} /> : <Users size={18} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className={`truncate text-[15px] leading-[22px] text-[var(--ds-text)] ${room.unread_count > 0 ? "font-semibold" : "font-medium"}`}>
                      {room.name}
                    </span>
                    {room.pinned_to_top && <Pin size={12} aria-label="Pinned" className="shrink-0 text-[var(--ds-text-muted)]" />}
                    {room.muted && <BellOff size={12} aria-label="Muted" className="shrink-0 text-[var(--ds-text-muted)]" />}
                  </span>
                  <span className={`block truncate text-[13px] leading-[18px] ${room.unread_count > 0 ? "text-[var(--ds-text)]" : "text-[var(--ds-text-muted)]"}`}>
                    {room.last_message
                      ? `${room.last_message.sender_name ? `${room.last_message.sender_name}: ` : ""}${room.last_message.body}`
                      : "No messages yet"}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {room.last_message?.created_at && (
                    <span className="text-[12px] text-[var(--ds-text-muted)]">{timeAgo(room.last_message.created_at)}</span>
                  )}
                  {room.unread_count > 0 && (
                    <span
                      className="min-w-[20px] rounded-full px-1.5 text-center text-[12px] font-semibold leading-5"
                      style={{ background: "var(--org-primary)", color: "var(--color-text-on-brand, #fff)" }}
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
                    className="flex w-11 shrink-0 items-center justify-center border-0 bg-transparent text-[var(--ds-text-muted)] hover:bg-[var(--ds-bg)] hover:text-[var(--ds-text)]"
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
