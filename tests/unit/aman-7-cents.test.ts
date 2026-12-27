import { expect, it } from "vitest";
import { formatCurrency } from "@/lib/utils";

it("shows both digits of the cents, and none for whole dollars", () => {
  expect([42.5, 42, 1300, 0, 0.1, 1234.56, -7.5].map(formatCurrency)).toEqual(["$42.50", "$42", "$1,300", "$0", "$0.10", "$1,234.56", "-$7.50"]);
});

it("rounds to the cent first, so a sum that is a hair off a whole dollar stays whole", () => {
  expect([99.999999, 0.1 + 0.2, 100.004].map(formatCurrency)).toEqual(["$100", "$0.30", "$100"]);
});
