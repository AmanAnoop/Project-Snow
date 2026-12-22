// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import AppError from "@/app/(app)/error";
import RootError from "@/app/error";
import { AppProviders } from "@/components/providers/app-providers";
import { ConfirmDialog, useConfirm } from "@/components/ui";

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); refresh.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("error screens", () => {
  it.each([["signed-in", AppError, "/home"], ["public", RootError, "/"]])("%s pages offer retry and a way home, and hide the raw error", (_n, Screen, home) => {
    const reset = vi.fn();
    render(<Screen error={Object.assign(new Error('relation "x" does not exist'), { digest: "abc123" })} reset={reset} />);
    expect(screen.getByRole("alert").textContent).not.toContain("relation");
    expect(screen.getByRole("alert").textContent).toContain("abc123");
    expect(screen.getByRole("link").getAttribute("href")).toBe(home);
    act(() => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(reset).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe("ConfirmDialog", () => {
  const base = { open: true, title: "Delete this task?", description: "This cannot be undone.", confirmLabel: "Delete task", danger: true };

  it("is announced as an alert with its title and starts on Cancel", async () => {
    render(<ConfirmDialog {...base} onClose={vi.fn()} onConfirm={vi.fn()} />);
    const dialog = screen.getByRole("alertdialog", { name: "Delete this task?" });
    expect(document.getElementById(dialog.getAttribute("aria-describedby")!)?.textContent).toBe("This cannot be undone.");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
  });

  it("does nothing but close on Cancel or Escape", () => {
    const onClose = vi.fn(); const onConfirm = vi.fn();
    render(<ConfirmDialog {...base} onClose={onClose} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("runs once on a double tap, stays open while saving, then closes", async () => {
    let finish = () => {};
    const onClose = vi.fn(); const onConfirm = vi.fn(() => new Promise<void>((r) => { finish = r; }));
    render(<ConfirmDialog {...base} onClose={onClose} onConfirm={onConfirm} />);
    const button = screen.getByRole("button", { name: "Delete task" });
    fireEvent.click(button); fireEvent.click(button);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    ["a returned reason", async () => "Only the treasurer can do this.", "Only the treasurer can do this."],
    ["a thrown error", async () => { throw new Error('relation "x"'); }, "Couldn't finish that. Try again."],
  ])("stays open and shows %s", async (_n, onConfirm, message) => {
    const onClose = vi.fn();
    render(<ConfirmDialog {...base} onClose={onClose} onConfirm={onConfirm} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Delete task" })); });
    expect(screen.getByRole("alert").textContent).toBe(message);
    expect(onClose).not.toHaveBeenCalled();
  });
});

/** Real example: what `if (!confirm("Delete this task?")) return;` becomes. */
function DeleteTask({ onDelete }: { onDelete: () => void }) {
  const confirm = useConfirm();
  const [kept, setKept] = useState(false);
  return (
    <button onClick={async () => {
      if (!(await confirm({ title: "Delete this task?", confirmLabel: "Delete task", danger: true }))) { setKept(true); return; }
      onDelete();
    }}>{kept ? "Kept" : "Delete"}</button>
  );
}

describe("useConfirm", () => {
  it("replaces the browser pop-up", async () => {
    const onDelete = vi.fn();
    render(<AppProviders><DeleteTask onDelete={onDelete} /></AppProviders>);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); });
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Kept" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Delete task" })); });
    expect(onDelete).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("puts the keyboard back where it was", async () => {
    render(<AppProviders><DeleteTask onDelete={vi.fn()} /></AppProviders>);
    const opener = screen.getByRole("button", { name: "Delete" });
    opener.focus();
    fireEvent.click(opener);
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Cancel"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); });
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("asks two questions in a row, each with its own answer", async () => {
    const answers: boolean[] = [];
    function Two() {
      const confirm = useConfirm();
      return <button onClick={async () => {
        answers.push(await confirm({ title: "First?", confirmLabel: "Yes to first" }));
        answers.push(await confirm({ title: "Second?", confirmLabel: "Yes to second" }));
      }}>Start</button>;
    }
    render(<AppProviders><Two /></AppProviders>);
    const opener = screen.getByRole("button", { name: "Start" });
    opener.focus();
    fireEvent.click(opener);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Yes to first" })); });
    expect(answers).toEqual([true]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Yes to second" })); });
    expect(answers).toEqual([true, true]);
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});
