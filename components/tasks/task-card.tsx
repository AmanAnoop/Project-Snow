"use client";

import {
  BadgeCheck, CheckCircle2, Circle, Clock, MoreHorizontal, User,
} from "lucide-react";
import { formatDate } from "@/lib/utils";
import { isPastDateKey } from "@/lib/datetime";
import { useOrg } from "@/hooks/use-org";
import { taskTypeFromTags, taskTypeLabel } from "@/lib/task-config";
import type { Task, TaskPriority, TaskStatus } from "@/types";

export const PRIORITY_DOT: Record<TaskPriority, string> = {
  urgent: "bg-red-500",
  high: "bg-orange-500",
  medium: "bg-yellow-400",
  low: "bg-gray-400",
};

export const STATUS_ICON: Record<TaskStatus, React.ReactNode> = {
  todo: <Circle size={16} className="text-muted-foreground" />,
  in_progress: <Clock size={16} className="text-blue-500" />,
  done: <CheckCircle2 size={16} className="text-green-500" />,
  cancelled: <Circle size={16} className="text-muted-foreground opacity-40" />,
};

export const STATUS_WORD: Record<TaskStatus, string> = { todo: "to do", in_progress: "in progress", done: "done", cancelled: "cancelled" };

interface TaskCardProps {
  task: Task & { assignees?: Array<{ assignee_name?: string | null }>; position_title?: string | null };
  onStatusChange: (id: string, status: TaskStatus) => void;
  onEdit: (task: Task) => void;
  onSelect?: (task: Task) => void;
}

export function TaskCard({ task, onStatusChange, onEdit, onSelect }: TaskCardProps) {
  const assigneeCount = task.assignees?.length ?? 0;
  const { orgTimeZone } = useOrg();
  const isOverdue = task.status !== "done" && task.status !== "cancelled" && isPastDateKey(task.due_date, orgTimeZone);
  const taskType = taskTypeFromTags(task.tags);
  const next: TaskStatus = task.status === "done" ? "todo" : task.status === "todo" ? "in_progress" : "done";

  return (
    <div
      className="bg-card border border-border rounded-xl p-3 shadow-card hover:shadow-card-md transition-shadow group cursor-pointer"
      onClick={() => onSelect?.(task)}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 flex-1 min-w-0">
          <button
            type="button"
            aria-label={`${task.title}: ${STATUS_WORD[task.status]}. Mark as ${STATUS_WORD[next]}`}
            onClick={(e) => {
              e.stopPropagation();
              onStatusChange(task.id, next);
            }}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full -my-3 -ml-3 -mr-2 hover:bg-bg-subtle"
          >
            {STATUS_ICON[task.status]}
          </button>
          <button type="button" onClick={(e) => { e.stopPropagation(); onSelect?.(task); }} className={`-my-2 min-h-11 min-w-0 flex-1 break-words py-2 text-left text-sm font-medium leading-snug ${task.status === "done" ? "line-through text-muted-foreground" : "text-foreground"}`}>
            {task.title}
          </button>
        </div>
        <button type="button" aria-label={`Edit ${task.title}`}
          onClick={(e) => { e.stopPropagation(); onEdit(task); }}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full -my-3 -mr-3 text-muted-foreground hover:bg-bg-subtle hover:text-foreground [@media(pointer:fine)]:opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
        >
          <MoreHorizontal size={14} />
        </button>
      </div>

      {task.description && (
        <p className="text-xs text-muted-foreground mt-1.5 ml-6 line-clamp-2">{task.description}</p>
      )}

      <div className="flex items-center justify-between mt-2.5 ml-6">
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className={`w-1.5 h-1.5 rounded-full ${PRIORITY_DOT[task.priority]}`} />
          <span className="text-[10px] bg-greek-50 text-greek-700 rounded-full px-1.5">{taskTypeLabel(taskType)}</span>
          {task.assignee_name && (
            <span className="text-xs text-muted-foreground flex items-center gap-0.5">
              <User size={10} />
              {task.assignee_name.split(" ")[0]}
              {assigneeCount > 1 && <span>+{assigneeCount - 1}</span>}
            </span>
          )}
          {task.position_title && (
            <span className="text-[10px] text-muted-foreground flex items-center gap-0.5" title="Assigned to this position: it moves to whoever holds it">
              <BadgeCheck size={10} aria-hidden />
              {task.position_title}
              {!task.assignee_name && <span className="sr-only"> (vacant)</span>}
            </span>
          )}
          {task.tags?.slice(0, 2).map((tag) => (
            <span key={tag} className="text-[10px] bg-surface-2 rounded-full px-1.5 text-muted-foreground">{tag}</span>
          ))}
        </div>
        {task.due_date && (
          <span className={`text-[10px] font-medium ${isOverdue ? "text-red-500" : "text-muted-foreground"}`}>
            {isOverdue ? "Overdue" : formatDate(task.due_date)}
          </span>
        )}
      </div>
    </div>
  );
}
