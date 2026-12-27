import { expect, test } from "@playwright/test";
import { password, phoneOf, signIn, trySignIn } from "./people.mjs";
import { NEXT_EVENT, SECOND_CHAPTER } from "../../scripts/seed-full-chapter.mjs";

const NO_SUCH_CHAPTER = "11111111-1111-4111-8111-111111111111";

test.describe("signing in", () => {
  test("a wrong password stays on the page and says so, the right one opens the chapter", async ({ page }) => {
    await trySignIn(page, "member", `${password()} and more`);
    await expect(page.getByText("Email or password is incorrect.").first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
    await signIn(page, "member");
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  });

  test("someone signed out can't open a chapter page or its data", async ({ page }) => {
    await page.goto("/payments");
    await expect(page).toHaveURL(/\/(onboarding|login)/);
    expect((await page.request.get(`/api/members?org_id=${NO_SUCH_CHAPTER}`)).status()).toBe(401);
  });
});

test.describe("dues", () => {
  test("a member sees what they owe, and nobody else's dues", async ({ page }) => {
    await signIn(page, "member");
    await page.goto("/payments");
    // This semester: $500 charged, $200 paid. Last semester: $400, all paid.
    const balance = page.getByRole("region", { name: "Your balance" });
    await expect(balance.getByText("$300", { exact: true })).toBeVisible();
    await expect(balance.getByText("$600 of $900 paid")).toBeVisible();
    await expect(page.getByText("Test Member 001")).toHaveCount(0);
    await expect(page.getByText("Outstanding")).toHaveCount(0);
  });

  test("the treasurer sees the chapter's total, and another chapter's president none of it", async ({ page, browser }) => {
    await signIn(page, "treasurer");
    await page.goto("/payments");
    await expect(page.getByText("Outstanding")).toBeVisible();
    await expect(page.getByText(/\d+ members owe/)).toBeVisible();

    const other = await phoneOf(browser, "otherPresident");
    await other.goto("/payments");
    await expect(other.getByText("Everyone is paid up")).toBeVisible();
    // The second chapter's name ends with the first one's, so both are matched whole.
    await expect(other.getByText(SECOND_CHAPTER.name, { exact: true }).first()).toBeAttached();
    await expect(other.getByText("Test Chapter (fake data)", { exact: true })).toHaveCount(0);
    await expect(other.getByText(/^Test (Member|Chapter) /)).toHaveCount(0);
  });
});

test("one event: a member says they're going, and it is still so after a reload", async ({ page }) => {
  await signIn(page, "member");
  await page.goto("/events");
  await page.getByRole("link", { name: new RegExp(NEXT_EVENT) }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: NEXT_EVENT })).toBeVisible();
  const going = page.getByRole("group", { name: "RSVP" }).getByRole("button", { name: "Going", exact: true });
  await going.click();
  await expect(going).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(going).toHaveAttribute("aria-pressed", "true");
});

test("one message: a member writes to the president, who reads it on their own phone", async ({ page, browser }) => {
  const words = `Hello from the browser test ${Date.now()}`;
  await signIn(page, "member");
  await page.goto("/chats?new=1");
  const people = page.getByRole("dialog", { name: "Message a member" });
  await people.getByPlaceholder("Search roster…").fill("Test Chapter President");
  await people.getByRole("button", { name: "Test Chapter President", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}/);
  await page.getByLabel("Message", { exact: true }).fill(words);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("log", { name: "Messages" }).getByText(words)).toBeVisible();

  const chat = new URL(page.url()).pathname;
  const president = await phoneOf(browser, "president");
  await president.goto(chat);
  await expect(president.getByRole("log", { name: "Messages" }).getByText(words)).toBeVisible();

  // Someone from another chapter opens the same address and gets nothing of it.
  const other = await phoneOf(browser, "otherPresident");
  await other.goto(chat);
  await expect(other.getByRole("link", { name: "Back to chats" })).toBeVisible();
  await expect(other.getByText(words)).toHaveCount(0);
});
