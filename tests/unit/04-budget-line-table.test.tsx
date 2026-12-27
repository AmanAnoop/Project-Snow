// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BudgetLineTable } from "@/components/budget/budget-line-table";

afterEach(cleanup);

it("saves an actual amount only when someone typed in the box", () => {
  const onUpdateActual = vi.fn();
  render(<BudgetLineTable
    lines={[{ id: "l1", category: "Chapter dues", type: "income", description: null, budgeted: 500, actual: 100 }]}
    onUpdateBudgeted={vi.fn()} onUpdateActual={onUpdateActual} onDelete={vi.fn()} />);
  const box = screen.getByDisplayValue("100");
  fireEvent.focus(box);
  fireEvent.blur(box);
  expect(onUpdateActual).not.toHaveBeenCalled();
  fireEvent.change(box, { target: { value: "60" } });
  expect(onUpdateActual).toHaveBeenCalledWith("l1", 60);
});
