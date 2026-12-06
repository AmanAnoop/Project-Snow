"use client";

import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import toast from "react-hot-toast";
import { Button, Section } from "@/components/ui";
import { memberJoinUrl } from "@/lib/invite-links";

interface InviteCodeCardProps {
  inviteCode: string | null | undefined;
  isAdmin: boolean;
  onCopy: () => void;
  onRegenerate: () => void;
}

/** The chapter's join link and code, with the real address of this site. */
export function InviteCodeCard({ inviteCode, isAdmin, onCopy, onRegenerate }: InviteCodeCardProps) {
  // The address is only known in the browser.
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const link = inviteCode && origin ? memberJoinUrl(origin, inviteCode) : "";

  async function copyLink() {
    if (!link) return;
    await navigator.clipboard.writeText(link);
    toast.success("Invite link copied");
  }

  return (
    <Section title="Invite members">
      {inviteCode ? (
        <>
          <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-2.5">
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">Join link</span>
              <span className="block break-all font-mono text-xs text-muted">{link || " "}</span>
            </span>
            <Button size="sm" variant="secondary" icon={<Copy size={14} />} onClick={copyLink} disabled={!link}>
              Copy link
            </Button>
          </div>
          <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-2.5">
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">Invite code</span>
              <span className="block font-mono text-sm tracking-widest text-foreground">{inviteCode}</span>
            </span>
            <span className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={onCopy}>
                Copy code
              </Button>
              {isAdmin && (
                <Button size="sm" variant="ghost" onClick={onRegenerate}>
                  Make a new code
                </Button>
              )}
            </span>
          </div>
          <p className="m-0 mt-2 text-xs text-muted">
            Anyone with the link or code can join your roster. Making a new code turns the old link off.
          </p>
        </>
      ) : (
        <p className="m-0 py-3 text-sm text-muted">This chapter has no invite code yet.</p>
      )}
    </Section>
  );
}
