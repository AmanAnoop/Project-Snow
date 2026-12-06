"use client";

import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui";
import { VIEW_AS_MEMBER_COOKIE } from "@/lib/member-home";

/** Lets an officer see Home the way a member sees it. Display only: it changes no permissions. */
export function ViewAsToggle({ viewingAsMember }: { viewingAsMember: boolean }) {
  const router = useRouter();
  function toggle() {
    document.cookie = viewingAsMember
      ? `${VIEW_AS_MEMBER_COOKIE}=; path=/; max-age=0; samesite=lax`
      : `${VIEW_AS_MEMBER_COOKIE}=1; path=/; max-age=86400; samesite=lax`;
    router.refresh();
  }
  return (
    <Button variant={viewingAsMember ? "primary" : "secondary"} onClick={toggle} icon={viewingAsMember ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}>
      {viewingAsMember ? "Back to officer view" : "View as member"}
    </Button>
  );
}
