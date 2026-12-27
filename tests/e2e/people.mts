import { expect, type Browser, type Page } from "@playwright/test";

/** The fake people, one for each thing they may do. All made by scripts/seed-test-chapter.mjs. */
export const PEOPLE = {
  president: "seed.chapter.president@example.test",
  treasurer: "seed.chapter.treasurer@example.test",
  member: "seed.chapter.general-member@example.test",
  suspended: "seed.chapter.suspended@example.test",
  otherPresident: "seed.second.president@example.test",
} as const;
export type Person = keyof typeof PEOPLE;

export function password(): string {
  const value = process.env.SEED_TEST_PASSWORD;
  if (!value) throw new Error("Set SEED_TEST_PASSWORD to the one the fake chapter was made with.");
  return value;
}

/** Fills in the real sign-in page and sends it. */
export async function trySignIn(page: Page, who: Person, secret: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(PEOPLE[who]);
  await page.getByLabel("Password").fill(secret);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Signs in as a person would, and waits until they are inside. */
export async function signIn(page: Page, who: Person): Promise<void> {
  await trySignIn(page, who, password());
  await expect(page).not.toHaveURL(/\/(login|home|onboarding)/);
}

/** Someone else, on their own phone. */
export async function phoneOf(browser: Browser, who: Person): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, who);
  return page;
}
