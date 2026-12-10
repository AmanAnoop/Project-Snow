import * as React from "react";
import { MoreHorizontal } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "./button";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}

const modalMax: Record<string, string> = { sm: "400px", md: "520px", lg: "640px", xl: "960px" };

export function Modal({ open, onClose, title, description, children, footer, size = "md" }: ModalProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent maxWidth={modalMax[size]}>
        <div className="border-b border-border py-4 pl-6 pr-14">
          <DialogTitle className="text-base font-semibold tracking-tight text-foreground">{title}</DialogTitle>
          {description ? <DialogDescription className="mt-1 text-[13px] text-muted">{description}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border px-6 py-4">{footer}</div>}
      </DialogContent>
    </Dialog>
  );
}

interface ActionMenuItem {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

export function ActionMenu({ label, items, className, variant = "primary" }: { label: string; items: ActionMenuItem[]; className?: string; variant?: "primary" | "secondary" }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant={variant} className={className} icon={<MoreHorizontal size={14} aria-hidden />}>
          {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {items.map((item) => (
          <DropdownMenuItem key={item.label} disabled={item.disabled} onSelect={() => item.onClick()}>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
