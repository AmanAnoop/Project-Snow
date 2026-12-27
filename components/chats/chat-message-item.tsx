"use client";

import { useEffect, useState } from "react";
import {
  Eye, EyeOff, MoreHorizontal, Pencil, Pin, Reply, Smile, Trash2,
} from "lucide-react";
import { Avatar, Badge, Button, Textarea } from "@/components/ui";
import { cn, timeAgo } from "@/lib/utils";
import type { ChatMessage } from "@/components/chats/types";

const QUICK_EMOJI = ["👍", "❤️", "😂", "🔥", "👏"];

interface ChatMessageItemProps {
  message: ChatMessage;
  isOwn: boolean;
  isWall: boolean;
  canModerate: boolean;
  userId: string | null;
  onReply: (message: ChatMessage) => void;
  onReact: (messageId: string, emoji: string) => void;
  onDelete: (messageId: string) => void;
  onPin: (messageId: string, pinned: boolean) => void;
  /** Sender only. Resolves true when saved. */
  onEdit?: (messageId: string, body: string) => Promise<boolean>;
  /** Officers only: hide someone's message, or show it again. */
  onHide?: (messageId: string, hidden: boolean) => void;
  onMarkRead?: (messageId: string) => void;
}

export function ChatMessageItem({
  message,
  isOwn,
  isWall,
  canModerate,
  userId,
  onReply,
  onReact,
  onDelete,
  onPin,
  onEdit,
  onHide,
  onMarkRead,
}: ChatMessageItemProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.body);
  const [saving, setSaving] = useState(false);
  const isHidden = Boolean(message.hidden_at);
  const reactionGroups = new Map<string, { count: number; mine: boolean }>();
  for (const r of message.reactions) {
    const prev = reactionGroups.get(r.emoji) ?? { count: 0, mine: false };
    reactionGroups.set(r.emoji, {
      count: prev.count + 1,
      mine: prev.mine || r.user_id === userId,
    });
  }

  useEffect(() => {
    if (isWall && onMarkRead && userId && !message.read_by.includes(userId) && !isOwn) {
      onMarkRead(message.id);
    }
  }, [isWall, message.id, message.read_by, onMarkRead, userId, isOwn]);

  return (
    <article
      className={cn(
        "group relative",
        // Announcement walls keep one card per post; conversations are a plain list.
        isWall
          ? "rounded-[10px] border border-border bg-bg-raised p-4"
          : "rounded-md px-2 py-1.5 hover:bg-bg-subtle",
        message.is_pinned && "bg-bg-subtle",
      )}
    >
      <div className="flex items-start gap-3">
        <Avatar name={message.sender_name ?? "Member"} size="sm" className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">{message.sender_name ?? "Member"}</span>
            <span className="text-xs text-muted">{timeAgo(message.created_at)}</span>
            {message.is_pinned && <Badge label="Pinned" color="gray" />}
            {message.edited_at && !isHidden && <span className="text-xs text-muted">(edited)</span>}
            {isHidden && <Badge label="Hidden by an officer" color="gray" />}
          </div>
          {editing ? (
            <div className="mt-1 space-y-2">
              <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Edit message" />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={saving || !draft.trim()}
                  onClick={async () => {
                    if (!onEdit) return;
                    setSaving(true);
                    const ok = await onEdit(message.id, draft.trim());
                    setSaving(false);
                    if (ok) setEditing(false);
                  }}
                >
                  Save
                </Button>
                <Button size="sm" variant="secondary" onClick={() => { setDraft(message.body); setEditing(false); }}>Cancel</Button>
              </div>
            </div>
          ) : (
            <p className={cn("m-0 mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed", isHidden ? "text-muted" : "text-foreground")}>
              {message.body}
            </p>
          )}
          {isHidden && (
            <p className="mt-1 text-xs text-muted">
              {isOwn ? "Only you and officers can see this message." : "Members can't see this message."}
            </p>
          )}

          {reactionGroups.size > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {Array.from(reactionGroups.entries()).map(([emoji, meta]) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onReact(message.id, emoji)}
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-sm [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11",
                    meta.mine
                      ? "border-border-strong bg-bg-subtle font-medium"
                      : "border-border bg-bg-subtle",
                  )}
                >
                  {emoji} {meta.count}
                </button>
              ))}
            </div>
          )}

          {isWall && message.read_by.length > 0 && (
            <p className="mt-2 text-xs text-muted">
              Seen by {message.read_by.length} {message.read_by.length === 1 ? "person" : "people"}
            </p>
          )}
        </div>

        <div className="relative">
          <Button
            variant="ghost"
            size="sm"
            // Hover does not exist on a phone, so the menu is always visible there.
            className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Message actions"
          >
            <MoreHorizontal size={16} />
          </Button>
          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 z-10 min-w-[140px] rounded-lg border border-border bg-bg-raised py-1 shadow-lg">
              <button
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-bg-subtle"
                onClick={() => { onReply(message); setMenuOpen(false); }}
              >
                <Reply size={14} /> Reply
              </button>
              {QUICK_EMOJI.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-bg-subtle"
                  onClick={() => { onReact(message.id, emoji); setMenuOpen(false); }}
                >
                  <Smile size={14} /> {emoji}
                </button>
              ))}
              {isOwn && onEdit && !isHidden && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-bg-subtle"
                  onClick={() => { setDraft(message.body); setEditing(true); setMenuOpen(false); }}
                >
                  <Pencil size={14} /> Edit
                </button>
              )}
              {canModerate && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-bg-subtle"
                  onClick={() => { onPin(message.id, !message.is_pinned); setMenuOpen(false); }}
                >
                  <Pin size={14} /> {message.is_pinned ? "Unpin" : "Pin"}
                </button>
              )}
              {canModerate && !isOwn && onHide && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-bg-subtle"
                  onClick={() => { onHide(message.id, !isHidden); setMenuOpen(false); }}
                >
                  {isHidden ? <Eye size={14} /> : <EyeOff size={14} />} {isHidden ? "Show again" : "Hide"}
                </button>
              )}
              {isOwn && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-bg-subtle"
                  onClick={() => { onDelete(message.id); setMenuOpen(false); }}
                >
                  <Trash2 size={14} /> Delete
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
