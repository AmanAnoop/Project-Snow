// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NotReady, notReadyMessage } from "@/components/ui";

describe("NotReady", () => {
  it("says what isn't on and who can turn it on", () => {
    expect(notReadyMessage("email")).toBe("Email isn't turned on yet. Ask the TouseOS team to turn it on.");
    expect(notReadyMessage("card_payments")).toBe("Card payments aren't turned on yet. Ask your treasurer to turn them on.");
    expect(notReadyMessage("texts", "chapter_owner")).toBe("Texting isn't turned on yet. Ask your chapter owner to turn it on.");
  });

  it("is read out when it appears, with what still works meanwhile", () => {
    render(<NotReady service="address_search" meanwhile="You can type the address yourself." />);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Address search isn't turned on yet. Ask the TouseOS team to turn it on. You can type the address yourself.");
  });
});
