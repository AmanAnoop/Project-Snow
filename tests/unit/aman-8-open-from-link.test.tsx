// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
let query = "new=1";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/payments",
  useSearchParams: () => new URLSearchParams(query),
}));

import { useOpenFromLink } from "@/hooks/use-open-from-link";

function Page({ allowed, open }: { allowed: boolean | null; open: () => void }) {
  useOpenFromLink(allowed, open);
  return null;
}

beforeEach(() => {
  replace.mockReset();
  query = "new=1";
});
afterEach(() => cleanup());

describe("useOpenFromLink", () => {
  it("opens the form once and takes ?new=1 off the address", () => {
    const open = vi.fn();
    const { rerender } = render(<Page allowed open={open} />);
    rerender(<Page allowed open={open} />);
    expect(open).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/payments", { scroll: false });
  });

  it("waits while access is loading, then opens", () => {
    const open = vi.fn();
    const { rerender } = render(<Page allowed={null} open={open} />);
    expect(open).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    rerender(<Page allowed open={open} />);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("does not open for someone who may not use the form, and still cleans the address", () => {
    const open = vi.fn();
    render(<Page allowed={false} open={open} />);
    expect(open).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("/payments", { scroll: false });
  });

  it("keeps the rest of the address", () => {
    query = "new=1&tab=owed";
    render(<Page allowed open={() => {}} />);
    expect(replace).toHaveBeenCalledWith("/payments?tab=owed", { scroll: false });
  });

  it("opens again when Create is used a second time on the same page", () => {
    const open = vi.fn();
    const { rerender } = render(<Page allowed open={open} />);
    query = "";
    rerender(<Page allowed open={open} />);
    query = "new=1";
    rerender(<Page allowed open={open} />);
    expect(open).toHaveBeenCalledTimes(2);
    expect(replace).toHaveBeenCalledTimes(2);
  });

  it("does nothing without ?new=1", () => {
    query = "tab=owed";
    const open = vi.fn();
    render(<Page allowed open={open} />);
    expect(open).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});
