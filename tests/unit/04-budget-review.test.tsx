// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BudgetReview } from "@/components/budget/budget-review";
import { formatCurrency } from "@/lib/utils";

afterEach(cleanup);
const money = (n: number) => formatCurrency(n).replace("$", "\\$");

it("lists each amount the sync left alone, and changes one only when asked", () => {
  const onUse = vi.fn();
  render(<BudgetReview kept={[{ lineId: "a", category: "Chapter dues", entered: 60, calculated: 100, lastSynced: 100 }, { lineId: "b", category: "Fines", entered: 20, calculated: 0, lastSynced: null }]} canEdit onUse={onUse} />);
  expect(screen.getByText(/2 amounts to review/)).toBeTruthy();
  expect(screen.getByText(new RegExp(`${money(60)} on the budget, ${money(100)} from the records`))).toBeTruthy();
  expect(onUse).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: `Use ${formatCurrency(100)} for Chapter dues` }));
  expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ lineId: "a", entered: 60 }));
});

it("shows nothing when there is nothing to review, and no button to people who only read", () => {
  const { container, rerender } = render(<BudgetReview kept={[]} canEdit onUse={vi.fn()} />);
  expect(container.textContent).toBe("");
  rerender(<BudgetReview kept={[{ lineId: "a", category: "Chapter dues", entered: 60, calculated: 100, lastSynced: null }]} canEdit={false} onUse={vi.fn()} />);
  expect(screen.queryByRole("button")).toBeNull();
});
