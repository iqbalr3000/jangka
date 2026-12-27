import { type Browser, expect, type Page } from "@playwright/test";

// Accounts created by onboarding.spec.ts; later projects depend on it.
export const ADMIN = { email: "ada@acme.co", password: "admin-password-123" };
export const MEMBER = { email: "rina@acme.co", password: "rina-password-123" };

/** Signs in through the login page in a fresh browser context. */
export async function signIn(browser: Browser, account: { email: string; password: string }) {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/$/);
  // Enabled once the shell has the user, which is also when its keyboard shortcuts are listening.
  await expect(page.getByRole("button", { name: /Search titles/ })).toBeEnabled();
  return page;
}

/** Opens the New document dialog from Home. */
export async function openNewDocument(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "New document", exact: true }).click();
  return page.getByRole("dialog", { name: "New document" });
}

/** Skips the interview, which opens first once a provider is connected. */
export async function writeMyself(page: Page) {
  const skip = page.getByRole("button", { name: /^Write it myself/ });
  const document = page.locator("article");
  await expect(skip.or(document)).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await expect(document).toBeVisible();
}

export const rail = (page: Page) => page.getByRole("navigation", { name: "Sections" });
/** The rail's heading, or the summary line it becomes when Activity takes its room. */
export const progress = (page: Page, text: string) =>
  page.getByText(text).filter({ visible: true });
export const activity = (page: Page) => page.getByRole("complementary", { name: "Activity" });

/** Opens the Activity panel, if it is closed, on one of its tabs. */
export async function openActivity(page: Page, tab: "chat" | "history" | "trace" | "comments") {
  const toggle = page.getByRole("button", { name: "Activity", exact: true });
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  await activity(page).getByRole("tab", { name: tab }).click();
  return activity(page);
}

/** `main` clips what doesn't fit, so each page's own scroll area is measured too, not just `html`. */
export async function expectNoSidewaysScroll(page: Page) {
  const scrollArea = page.locator("main .overflow-auto").filter({ visible: true });
  await expect(scrollArea.first()).toBeVisible();
  const overflowing = await page
    .locator("html, main, main header, main .overflow-auto")
    .evaluateAll((elements) =>
      elements
        // Something scrollable inside the page, like the permission matrix, scrolls on purpose.
        .filter((element) => !element.parentElement?.closest(".overflow-auto"))
        .filter((element) => element.scrollWidth > element.clientWidth)
        .map((e) => `${e.tagName} ${e.className}: ${e.scrollWidth} > ${e.clientWidth}`),
    );
  expect(overflowing).toEqual([]);
}

export const composer = (page: Page) =>
  page.getByRole("textbox", { name: "Message the assistant" });

export async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await composer(page).press("ControlOrMeta+Enter");
}
