"use client";

/**
 * Dialog primitives on Radix UI: focus is trapped and restored, Escape and
 * outside click close, and the title/description are announced.
 * Adapted from shadcn/ui (MIT) — see THIRD_PARTY.md.
 */
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * On a phone the keyboard covers the bottom of the page without shrinking it,
 * so a sheet pinned to the bottom would hide its own buttons. This lifts the
 * panel by the covered height and keeps it within what is still visible.
 */
function useKeyboardSpace() {
  // Kept in state: the panel only exists while the dialog is open.
  const [panel, setPanel] = React.useState<HTMLElement | null>(null);
  React.useEffect(() => {
    const view = window.visualViewport;
    if (!panel || !view) return;
    const fit = () => {
      // Pinch zoom also shrinks the visible part; leave the panel where it is.
      const covered = view.scale > 1.01 ? 0 : Math.round(window.innerHeight - view.height - view.offsetTop);
      if (covered <= 0) {
        for (const name of ["--keyboard", "--visible", "--safe-bottom"]) panel.style.removeProperty(name);
        return;
      }
      panel.style.setProperty("--keyboard", `${covered}px`);
      panel.style.setProperty("--visible", `${Math.round(view.height)}px`);
      // The keyboard already covers the home indicator.
      panel.style.setProperty("--safe-bottom", "0px");
      if (panel.contains(document.activeElement)) document.activeElement?.scrollIntoView?.({ block: "nearest" });
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    };
  }, [panel]);
  return setPanel;
}

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
export const DialogPortal = DialogPrimitive.Portal;

export const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, style, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn("fixed inset-0 z-50", className)}
    style={{ background: "var(--modal-backdrop)", ...style }}
    {...props}
  />
));
DialogOverlay.displayName = "DialogOverlay";

type DialogContentProps = React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  /** Max width of the panel on screens wider than a phone. */
  maxWidth?: string;
  hideClose?: boolean;
};

export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(({ className, children, maxWidth = "520px", hideClose, style, ...props }, ref) => {
  const setPanel = useKeyboardSpace();
  const refs = React.useCallback((node: HTMLDivElement | null) => {
    setPanel(node);
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }, [ref, setPanel]);
  return (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={refs}
      className={cn(
        // Phone: a sheet pinned to the bottom. Larger screens: a centred panel.
        "fixed z-50 flex max-h-[min(92dvh,calc(var(--visible,100dvh)-8px))] w-full flex-col overflow-hidden border border-border bg-card text-foreground shadow-lg outline-none",
        "inset-x-0 bottom-[var(--keyboard,0px)] rounded-t-2xl pb-[var(--safe-bottom,env(safe-area-inset-bottom,0px))]",
        "sm:inset-auto sm:left-1/2 sm:top-[calc(50%-var(--keyboard,0px)/2)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl sm:pb-0",
        className,
      )}
      style={{ maxWidth: `min(100vw, ${maxWidth})`, marginInline: "auto", ...style }}
      {...props}
    >
      {children}
      {!hideClose && (
        <DialogPrimitive.Close
          className="absolute right-3 top-2 inline-flex size-11 items-center justify-center rounded-lg text-muted hover:bg-bg-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-org-primary)]"
          aria-label="Close dialog"
        >
          <X size={18} aria-hidden />
        </DialogPrimitive.Close>
      )}
    </DialogPrimitive.Content>
  </DialogPortal>
  );
});
DialogContent.displayName = "DialogContent";

export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;

/** A panel that slides in from the left: the phone navigation drawer. */
export const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { label: string }
>(({ className, children, label, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      aria-label={label}
      aria-describedby={undefined}
      className={cn("fixed inset-y-0 left-0 z-50 h-full max-w-[85vw] pb-[env(safe-area-inset-bottom,0px)] pt-[env(safe-area-inset-top,0px)] outline-none", className)}
      {...props}
    >
      <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
      {children}
    </DialogPrimitive.Content>
  </DialogPortal>
));
SheetContent.displayName = "SheetContent";
