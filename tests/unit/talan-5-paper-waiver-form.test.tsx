// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RecordPaperWaiver } from "@/components/waivers/record-paper-waiver";

const ORG = "11111111-1111-4111-8111-111111111111";
const PLAYER = "22222222-2222-4222-8222-222222222222";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("the form asks for the player, the waiver and the file, then sends them", async () => {
  const fetched = vi.fn(async (..._args: unknown[]) => Response.json({}, { status: 201 }));
  vi.stubGlobal("fetch", fetched);
  const onRecorded = vi.fn();
  render(<RecordPaperWaiver orgId={ORG} players={[{ id: PLAYER, name: "Pat" }]} onRecorded={onRecorded} />);
  fireEvent.click(screen.getByRole("button", { name: "Record a paper copy" }));
  const save = await screen.findByRole("button", { name: "Record" });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Player"), { target: { value: PLAYER } });
  fireEvent.change(screen.getByLabelText("Waiver"), { target: { value: "medical" } });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Photo or scan of the signed copy"), { target: { files: [new File(["x"], "s.pdf", { type: "application/pdf" })] } });
  fireEvent.click(save);
  await waitFor(() => expect(onRecorded).toHaveBeenCalled());
  const [address, init] = fetched.mock.calls[0] as [string, { body: FormData }];
  expect(address).toBe("/api/waivers/paper");
  expect([init.body.get("member_id"), init.body.get("waiver_type")]).toEqual([PLAYER, "medical"]);
});
