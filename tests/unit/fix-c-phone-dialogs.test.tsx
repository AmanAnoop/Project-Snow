// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Modal } from "@/components/ui/modal";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");

/** The visible part of a phone screen, which shrinks when the keyboard opens. */
function phone() {
  const view = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  vi.stubGlobal("visualViewport", view);
  vi.stubGlobal("innerHeight", 800);
  return {
    set(patch: Partial<typeof view>) {
      Object.assign(view, patch);
      act(() => { view.dispatchEvent(new Event("resize")); });
    },
  };
}

const open = () => {
  render(<Modal open onClose={() => {}} title="Log hours" footer={<button type="button">Save</button>}><input aria-label="Notes" /></Modal>);
  return screen.getByRole("dialog");
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("dialogs on a phone", () => {
  it("are drawn above the bottom bar", () => {
    const bar = Number(/\.ds-bottom-nav \{[^}]*z-index: (\d+)/.exec(css)?.[1]);
    expect(bar).toBeLessThan(50);
    expect(open().className).toContain("z-50");
  });

  it("move up above the keyboard, and back when it closes", () => {
    const screenSize = phone();
    const dialog = open();
    screenSize.set({ height: 500 });
    expect(dialog.style.getPropertyValue("--keyboard")).toBe("300px");
    expect(dialog.style.getPropertyValue("--visible")).toBe("500px");
    screenSize.set({ height: 800 });
    expect(dialog.style.getPropertyValue("--keyboard")).toBe("");
  });

  it("allow for a page the keyboard has scrolled", () => {
    const screenSize = phone();
    const dialog = open();
    screenSize.set({ height: 500, offsetTop: 100 });
    expect(dialog.style.getPropertyValue("--keyboard")).toBe("200px");
  });

  it("stay put while someone pinches to zoom", () => {
    const screenSize = phone();
    const dialog = open();
    screenSize.set({ height: 400, scale: 2 });
    expect(dialog.style.getPropertyValue("--keyboard")).toBe("");
  });
});
