import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// Structure follows shadcn/ui's button (MIT); variants and tokens are this project's.
export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full text-[13px] font-semibold " +
    "transition-[background-color,box-shadow,transform,opacity] duration-fast ease-out-soft " +
    "active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 " +
    "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-org-text)] " +
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        /** The one main action on a screen. */
        primary: "bg-ink text-ink-foreground hover:opacity-90",
        /** Money and other chapter-branded actions (Pay, Collect). */
        accent: "bg-primary text-primary-foreground hover:opacity-90",
        secondary: "bg-bg-raised text-foreground shadow-[inset_0_0_0_1px_var(--color-border)] hover:bg-bg-subtle",
        outline: "bg-transparent text-foreground shadow-[inset_0_0_0_1px_var(--color-border)] hover:bg-bg-subtle",
        ghost: "bg-transparent text-foreground hover:bg-bg-subtle",
        danger: "bg-error text-white hover:opacity-90",
      },
      // On a touch screen every button can be tapped across at least 44px
      // (DESIGN.md). Medium grows to 44px. Small grows to 40px, and its tap
      // area reaches 2px past its top and bottom edges to make 44px. With a
      // mouse they stay as drawn.
      size: {
        sm:
          "relative h-8 px-3 text-xs [@media(pointer:coarse)]:min-h-10 " +
          "[@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:inset-x-0 " +
          "[@media(pointer:coarse)]:after:-inset-y-0.5 [@media(pointer:coarse)]:after:content-['']",
        md: "h-10 px-4 [@media(pointer:coarse)]:min-h-11",
        lg: "h-11 px-6 text-sm",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
  /** Render the child element (for example a link) with button styling. */
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant, size, loading, icon, asChild, children, className, disabled, ...props }, ref) => {
    if (asChild) {
      return (
        <Slot ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props}>
          {children}
        </Slot>
      );
    }
    return (
      <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
        {loading ? <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden /> : icon}
        {children}
      </button>
    );
  },
);
Button.displayName = "Button";
