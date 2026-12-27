// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/components/ui/confirm-dialog";
import { NmeModuleEditor } from "@/components/nme/nme-module-editor";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const lesson = (required_when_shown: boolean) =>
  ({ id: "m1", title: "One", description: "", content: "", is_required: false, order_index: 0, is_hidden: true, required_when_shown, quiz_questions: [] });

it.each([true, false])("editing a hidden lesson shows and saves its requirement when shown (%s)", (required) => {
  const fetched = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetched);
  render(<ConfirmProvider><NmeModuleEditor orgId="o1" modules={[lesson(required)]} onSaved={() => {}} /></ConfirmProvider>);
  expect(screen.getByText(new RegExp(`${required ? "required" : "optional"} when shown`))).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(required);
  fireEvent.click(screen.getByRole("button", { name: /^(Save|Update)/ }));
  expect(JSON.parse(String((fetched.mock.calls[0] as unknown as [string, RequestInit])[1].body)).isRequired).toBe(required);
});
