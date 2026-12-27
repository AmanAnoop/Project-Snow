// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AcademicProfileFields } from "@/components/profile/academic-profile-fields";

afterEach(cleanup);
const touch = () => {
  const css = readFileSync("app/globals.css", "utf8");
  const start = css.indexOf("@media (pointer: coarse)");
  return css.slice(start, css.indexOf("\n}\n", start));
};

it("small links, boxes and the phone menu are 44px to a finger (#284)", () => {
  expect(touch()).toMatch(/\.ds-tap::after \{[^}]*height: 44px/);
  expect(touch()).toMatch(/\.ds-input \{ height: 44px/);
  expect(touch()).toMatch(/\.ds-sidebar-nav-item \{ height: 44px/);
});

it("the class year has the whole width on a phone (#279)", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
  const { container } = render(<AcademicProfileFields values={{ classYear: "", major: "", hometown: "" }} onChange={() => {}} />);
  expect(screen.getByLabelText("Class year")).toBeTruthy();
  // A field that spans two columns on a phone brings back the second column and squeezes the rest.
  expect(container.querySelector(".col-span-2")).toBeNull();
  vi.unstubAllGlobals();
});
