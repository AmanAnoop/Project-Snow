// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button, buttonVariants } from "@/components/ui/button";

afterEach(cleanup);

describe("buttons are big enough to tap on a phone (#284)", () => {
  it("grows a medium button to 44px on a touch screen", () => {
    expect(buttonVariants({ size: "md" })).toContain("[@media(pointer:coarse)]:min-h-11");
  });

  it("grows a small button to 40px and reaches past its edges to a 44px tap area", () => {
    const cls = buttonVariants({ size: "sm" });
    expect(cls).toContain("[@media(pointer:coarse)]:min-h-10");
    expect(cls).toContain("relative");
    expect(cls).toContain("[@media(pointer:coarse)]:after:-inset-y-0.5");
  });

  it("keeps the touch size when a screen sets its own height", () => {
    render(<Button size="sm" className="h-7">Clear</Button>);
    const cls = screen.getByRole("button", { name: "Clear" }).className;
    expect(cls).toContain("h-7");
    expect(cls).toContain("[@media(pointer:coarse)]:min-h-10");
  });

  it("leaves the large button alone", () => {
    expect(buttonVariants({ size: "lg" })).not.toContain("pointer:coarse");
  });
});

describe("other shared pieces at phone size (#284)", () => {
  it("makes tabs 44px tall on a touch screen", async () => {
    const { Tabs } = await import("@/components/ui");
    render(<Tabs tabs={[{ id: "a", label: "Upcoming" }, { id: "b", label: "Past" }]} active="a" onChange={() => {}} />);
    expect(screen.getByRole("tab", { name: "Upcoming" }).className).toContain("[@media(pointer:coarse)]:min-h-11");
  });

  it("keeps Home's photo badges at 11px or larger", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("app/(app)/dashboard/page.tsx", "utf8")).not.toMatch(/text-\[(9|10)px\]/);
  });
});
