"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Opens a page's form when its address ends in `?new=1`, as the Create button
 * links do. `allowed` is null while the person's access is still loading, then
 * true or false. Either way the `new` part comes off the address once, so going
 * back or reloading doesn't open the form again.
 */
export function useOpenFromLink(allowed: boolean | null, open: () => void) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const handled = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (handled.current || allowed === null || params.get("new") !== "1") return;
    handled.current = true;
    if (allowed) openRef.current();
    const rest = new URLSearchParams(params.toString());
    rest.delete("new");
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [allowed, params, pathname, router]);
}
