import Link from "next/link";
import {
  BookOpen, CalendarCheck, ClipboardCheck, CheckSquare, ChevronRight, DollarSign, FileSignature, GraduationCap, Scale, Wrench,
} from "lucide-react";
import { EmptyState, LocalTime, Section } from "@/components/ui";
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

const row = "flex min-h-12 items-center gap-3 border-b border-border py-2 text-sm no-underline transition-colors duration-fast hover:bg-bg-subtle";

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
  const shown = todos.slice(0, limit);
  return (
    <Section title="My to-dos" action={todos.length > limit ? <span className="text-xs text-muted">{todos.length - limit} more</span> : undefined}>
      {shown.length === 0 ? (
        <EmptyState title="You're all caught up" description="Nothing needs you right now." />
      ) : (
        <ul className="m-0 list-none p-0" aria-label="My to-dos">
          {shown.map((t) => {
            const Icon = ICON[t.kind];
            return (
              <li key={t.id}>
                <Link href={t.href} className={row}>
                  <Icon size={16} aria-hidden className={t.urgency === "overdue" ? "shrink-0 text-error" : "shrink-0 text-muted"} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{t.title}</span>
                    <DueLine todo={t} />
                  </span>
                  <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
