import { expect, type Page, test } from "@playwright/test";
import { ADMIN, activity, openNewDocument, rail, signIn, writeMyself } from "../session";

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main" });

async function expectNoSidewaysScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page
    .locator("html")
    .evaluate((html) => ({ scrollWidth: html.scrollWidth, clientWidth: html.clientWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

test("a broken diagram offers Fix with assistant", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  // N opens New document outside inputs.
  await page.keyboard.press("n");
  await page.getByLabel("Title").fill("Layout check");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByLabel("Document title")).toHaveValue("Layout check");
  await writeMyself(page);

  await page.getByRole("textbox", { name: "User Flow", exact: true }).click();
  await page.keyboard.type("/diagram");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "source", exact: true }).click();
  await page.getByLabel("Mermaid source").fill("flowchart TD\n  A -->");
  await expect(page.getByText("Render error")).toBeVisible();

  // The fake provider's fix ("Fake") doesn't render either, so the worker check rejects it.
  await page.getByRole("button", { name: "Fix with assistant" }).click();
  await expect(page.getByText("The assistant couldn't fix this diagram.")).toBeVisible();
  await expect(page.getByLabel("Mermaid source")).toHaveValue("flowchart TD\n  A -->");
});

test("the document layout adapts to narrower screens", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  const dialog = await openNewDocument(page);
  await dialog.getByLabel("Title").fill("Narrow check of a refund document with a long title");
  await dialog.getByRole("button", { name: "Create" }).click();
  await writeMyself(page);
  await page.getByRole("textbox", { name: "Overview", exact: true }).click();
  await page.keyboard.type("Refunds take a week.");
  await expect(rail(page)).toContainText("1 of 12 written");
  const title = page.getByLabel("Document title");
  const summary = page.getByText("Show sections");

  // The sections stand beside the text, and the title keeps its room next to the actions.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(rail(page)).toBeVisible();
  await expect(summary).toBeHidden();
  expect((await title.boundingBox())?.width).toBeGreaterThanOrEqual(120);
  await expectNoSidewaysScroll(page);

  // With Activity open there is no room for both: the sections become a line.
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await expect(activity(page)).toBeVisible();
  await expect(summary).toBeVisible();
  await activity(page).getByRole("button", { name: "Close activity" }).click();

  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(summary).toBeVisible();
    expect((await title.boundingBox())?.width).toBeGreaterThanOrEqual(120);
    await expectNoSidewaysScroll(page);
  }

  await summary.click();
  await rail(page)
    .getByRole("button", { name: /Risks & Mitigations/ })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Risks & Mitigations", exact: true }),
  ).toBeInViewport();
  await expect(rail(page)).toBeHidden();
});

test("the rail marks the section being read and scrolls to another", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  const dialog = await openNewDocument(page);
  await dialog.getByLabel("Title").fill("Rail check");
  await dialog.getByRole("button", { name: "Create" }).click();
  await writeMyself(page);
  const current = rail(page).locator("[aria-current=location]");
  await expect(current).toContainText("Overview");

  await rail(page)
    .getByRole("button", { name: /Out of Scope/ })
    .click();
  await expect(page.getByRole("heading", { name: "Out of Scope" })).toBeInViewport();
  await expect(current).toContainText("Out of Scope");
});

test("the sidebar is on every page, opens a document from the tree, and becomes a drawer", async ({
  browser,
}) => {
  const page = await signIn(browser, ADMIN);
  await sidebar(page).getByRole("button", { name: "New collection" }).click();
  await page.getByLabel("Name").fill("Tree check");
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByRole("button", { name: "New document", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New document" });
  await expect(dialog).toContainText("People with access to Tree check can see it.");
  await dialog.getByLabel("Title").fill("Tree document");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByLabel("Document title")).toHaveValue("Tree document");

  for (const path of ["/", "/reviews", "/personal", "/archived", "/search"]) {
    await page.goto(path);
    await expect(sidebar(page).getByRole("link", { name: /^Tree check/ })).toBeVisible();
  }

  await sidebar(page).getByRole("button", { name: "Expand Tree check" }).click();
  await sidebar(page)
    .getByRole("link", { name: /Tree document/ })
    .click();
  await expect(page.getByLabel("Document title")).toHaveValue("Tree document");
  await expect(sidebar(page)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sidebar(page)).toBeHidden();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await sidebar(page).getByRole("link", { name: "Home" }).click();
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(sidebar(page)).toBeHidden();
  await expectNoSidewaysScroll(page);

  // Going Back to the page the drawer was opened on doesn't open it again.
  await page.goBack();
  await expect(page.getByLabel("Document title")).toHaveValue("Tree document");
  await expect(sidebar(page)).toBeHidden();

  // The link of the page already shown closes it too.
  await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await sidebar(page).getByRole("link", { name: "Home" }).click();
  await expect(sidebar(page)).toBeHidden();
});

test("no page scrolls sideways on a phone", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.setViewportSize({ width: 360, height: 780 });
  const pages = [
    ["/", "Home"],
    ["/reviews", "Reviews"],
    ["/personal", "Personal"],
    ["/archived", "Archived"],
    ["/search?q=refund", "Search"],
    ["/admin/users", "Users & invites"],
    ["/admin/groups", "Groups"],
    ["/admin/permissions", "Permissions"],
    ["/admin/llm", "LLM providers"],
    ["/admin/auth", "Authentication"],
    ["/admin/templates", "Templates"],
    ["/admin/usage", "Usage"],
    ["/admin/audit", "Audit log"],
  ] as const;

  for (const [path, heading] of pages) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expectNoSidewaysScroll(page);
  }
});
