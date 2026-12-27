// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgTimeZone: "America/Chicago" }) }));
import { TaskKanbanBoard } from "@/components/tasks/task-kanban-board";
import type { Task } from "@/types";

afterEach(cleanup);
const task = { id: "t1", title: "Book the DJ", status: "todo", priority: "high", due_date: null, tags: [], description: null } as unknown as Task;
const board = () => {
  const on = { status: vi.fn(), edit: vi.fn(), select: vi.fn(), add: vi.fn() };
  const { container } = render(<TaskKanbanBoard columns={[{ id: "todo", label: "To do", tasks: [task] }, { id: "in_progress", label: "In progress", tasks: [] }, { id: "done", label: "Done", tasks: [] }] as never} loading={false} onStatusChange={on.status} onEdit={on.edit} onSelect={on.select} onAdd={on.add} />);
  return { ...on, container };
};

describe("the task board without a mouse", () => {
  it("opens, edits and moves on a task with buttons that say what they do", () => {
    const { select, edit, status } = board();
    fireEvent.click(screen.getByRole("button", { name: "Book the DJ" }));
    expect(select).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Edit Book the DJ" }));
    expect(edit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Book the DJ: to do. Mark as in progress" }));
    expect(status).toHaveBeenCalledWith("t1", "in_progress");
    expect(select).toHaveBeenCalledTimes(1);
  });
  it("has no problems axe can find", async () => {
    const { container } = board();
    const { violations } = await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(", ")}`)).toEqual([]);
  });
});

it("every progress bar has a name, so a screen reader says what it measures", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith(".tsx") ? [join(dir, f.name)] : []));
  const unnamed = [...files("app"), ...files("components")].flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/<ProgressBar\b[\s\S]*?\/>/g)].filter(([bar]) => !/\b(label|ariaLabel)=/.test(bar)).map(([bar]) => `${file}: ${bar.slice(0, 80)}`));
  expect(unnamed).toEqual([]);
});
