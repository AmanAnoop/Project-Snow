"use client";

import { useState } from "react";
import Link from "next/link";
import {
  BookOpen, CalendarCheck, Check, ClipboardCheck, CheckSquare, ChevronRight, DollarSign, FileSignature, GraduationCap, Scale, Wrench,
} from "lucide-react";
import { EmptyState, LocalTime, Section } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import type { Todo, TodoKind } from "@/lib/todos";

const ICON: Record<TodoKind, typeof DollarSign> = {
  dues: DollarSign,
  task: CheckSquare,
  form: FileSignature,
  rsvp: CalendarCheck,
  nme: GraduationCap,
  study_hours: BookOpen,
  obligation: Scale,
  approval: ClipboardCheck,
  maintenance: Wrench,
};

const row = "flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2 text-sm no-underline transition-colors duration-fast hover:bg-bg-subtle";

function DueLine({ todo }: { todo: Todo }) {
  if (todo.urgency === "overdue") return <span className="block text-xs font-medium text-error">Overdue</span>;
  if (todo.kind === "rsvp" && todo.due) {
    return <span className="block text-xs text-muted"><LocalTime iso={todo.due} /></span>;
  }
  if (todo.due) {
    return (
      <span className={`block text-xs ${todo.urgency === "soon" ? "font-medium text-foreground" : "text-muted"}`}>
        Due <LocalTime iso={todo.due} style="day" />
      </span>
    );
  }
  return todo.detail ? <span className="block text-xs text-muted">{todo.detail}</span> : null;
}

/** "My to-dos": one list drawn from every module (lib/todos.ts). */
export function MyTodos({ todos, limit = 8 }: { todos: Todo[]; limit?: number }) {
  const [pages, setPages] = useState(1);
  const [done, setDone] = useState<string[]>([]);
  const left = todos.filter((t) => !done.includes(t.id));
  const shown = left.slice(0, limit * pages);
  const more = Math.min(limit, left.length - shown.length);

  /** Gone from the list at once, and back in its place when it wasn't saved. */
  async function finish(todo: Todo) {
    setDone((ids) => [...ids, todo.id]);
    const r = await mutate("/api/tasks", { method: "PATCH", body: { id: todo.id.replace(/^task:/, ""), status: "done" } }, { success: "Task finished", failure: "That wasn't saved. Try again." });
    if (!r.ok) setDone((ids) => ids.filter((id) => id !== todo.id));
  }

  return (
    <Section title="My to-dos">
      {shown.length === 0 ? (
        <EmptyState title="You're all caught up" description="Nothing needs you right now." />
      ) : (
        <ul className="m-0 list-none p-0" aria-label="My to-dos">
          {shown.map((t) => {
            const Icon = ICON[t.kind];
            return (
              <li key={t.id} className="flex items-center border-b border-border">
                <Link href={t.href} className={row}>
                  <Icon size={16} aria-hidden className={t.urgency === "overdue" ? "shrink-0 text-error" : "shrink-0 text-muted"} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{t.title}</span>
                    <DueLine todo={t} />
                  </span>
                  <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
                </Link>
                {t.kind === "task" && (
                  <button type="button" onClick={() => { void finish(t); }} aria-label={`Mark ${t.title} done`} title="Mark done" className="inline-flex min-h-11 min-w-11 items-center justify-center text-muted hover:text-foreground">
                    <Check size={16} aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {more > 0 && (
        <button type="button" onClick={() => setPages((n) => n + 1)} className="min-h-11 text-sm font-medium text-foreground underline underline-offset-4">Show {more} more</button>
      )}
    </Section>
  );
}
