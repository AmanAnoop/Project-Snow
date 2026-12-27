"use client";

import { createContext, useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { QuickChoices, QuickSheet } from "@/components/ui/quick-sheet";
import { PollSheet, TaskSheet } from "@/components/layout/create-sheets";
import { usePermissions } from "@/hooks/use-permissions";
import { createOptionsFor, type CreateKind, type CreateOption } from "@/lib/sidebar-create";
import type { Permission } from "@/lib/permissions";

interface CreateAccess {
  options: CreateOption[];
  /** True until this person's permissions have loaded. */
  loading: boolean;
  can: (permission: Permission) => boolean;
}

const CreateAccessContext = createContext<CreateAccess | null>(null);

/**
 * Looks up once what this person can do, for the Create button and the short
 * menu under it. Put it inside ActiveOrgProvider so the lookup uses the chapter
 * the page shows. Only mounted with `short_menu` on.
 */
export function CreateAccessProvider({ orgType, featureFlags, children }: { orgType: string; featureFlags: Record<string, boolean>; children: React.ReactNode }) {
  const { can, loading } = usePermissions();
  const options = createOptionsFor(orgType, can, featureFlags);
  return <CreateAccessContext.Provider value={{ options, loading, can }}>{children}</CreateAccessContext.Provider>;
}

/** This person's access for the shell, or null when `short_menu` is off. */
export function useShellAccess(): CreateAccess | null {
  return useContext(CreateAccessContext);
}

interface CreateButtonProps {
  /** "bar" sits in the phone's bottom bar; "sidebar" is the wide button on a computer. */
  variant: "bar" | "sidebar";
}

interface Pick {
  kind: CreateKind | null;
}

const START: Pick = { kind: null };

/**
 * One "+" for making things. It offers only what this person can make, and
 * each choice opens a quick sheet here, or the page where that thing is made. Shown only with `short_menu` on,
 * under a CreateAccessProvider.
 */
export function CreateButton({ variant }: CreateButtonProps) {
  const router = useRouter();
  const access = useContext(CreateAccessContext);
  const [open, setOpen] = useState(false);
  const [making, setMaking] = useState<CreateKind | null>(null);
  // Loaded on first use, then kept, so a sheet closed by accident still has its answers.
  const [used, setUsed] = useState<CreateKind[]>([]);
  if (!access) return null;
  const { options, loading } = access;
  if (!loading && options.length === 0) return null;

  const button =
    variant === "bar" ? (
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={loading}
        aria-busy={loading || undefined}
        className="ds-bottom-nav-item disabled:opacity-60"
        data-active="false"
        style={{ position: "relative", background: "none", border: 0, cursor: loading ? "default" : "pointer", fontFamily: "inherit" }}
        aria-haspopup="dialog"
      >
        <span className="flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground" aria-hidden>
          <Plus size={18} strokeWidth={2} />
        </span>
        Create
      </button>
    ) : (
      <Button
        variant="secondary"
        size="lg"
        icon={<Plus size={16} aria-hidden />}
        className="w-full"
        aria-haspopup="dialog"
        aria-busy={loading || undefined}
        disabled={loading}
        onClick={() => setOpen(true)}
      >
        Create
      </Button>
    );

  return (
    <>
      {button}
      <QuickSheet<Pick>
        open={open}
        onClose={() => setOpen(false)}
        title="Create"
        initial={START}
        submitLabel="Open"
        steps={[
          {
            id: "kind",
            question: "What do you want to make?",
            content: ({ values, set, next }) => (
              <QuickChoices
                label="What do you want to make?"
                value={values.kind}
                options={options.map((option) => ({ value: option.kind, label: option.label, detail: option.detail }))}
                onChange={(kind) => {
                  set({ kind });
                  next();
                }}
              />
            ),
            check: (values) => (values.kind ? undefined : "Pick one to go on."),
          },
        ]}
        onSubmit={(values) => {
          const option = options.find((item) => item.kind === values.kind);
          if (!option) return "That isn't something you can make here. Pick another.";
          if (option.sheet) {
            setMaking(option.kind);
            setUsed((all) => (all.includes(option.kind) ? all : [...all, option.kind]));
          }
          else router.push(option.href);
        }}
      />
      {used.includes("task") && <TaskSheet open={making === "task"} onClose={() => setMaking(null)} />}
      {used.includes("poll") && <PollSheet open={making === "poll"} onClose={() => setMaking(null)} />}
    </>
  );
}
