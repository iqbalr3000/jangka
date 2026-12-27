import { expect, type Page, test } from "@playwright/test";
import {
  ADMIN,
  expectNoSidewaysScroll,
  openActivity,
  openNewDocument,
  rail,
  signIn,
  writeMyself,
} from "../session";

const versionLabel = (page: Page, text: string) => page.getByText(text, { exact: true });

const prdTemplates = (page: Page) => page.getByRole("region", { name: "PRD templates" });

async function familyAction(page: Page, family: string, action: string) {
  await page.getByRole("button", { name: `Actions for ${family}` }).click();
  await page.getByRole("menuitem", { name: action }).click();
}

test("an admin publishes a custom PRD template and new PRDs use it", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.goto("/admin/templates");
  await familyAction(page, "Product Requirements Document", "Duplicate…");
  await page.getByLabel("Name").fill("Acme PRD");
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Acme PRD");
  await expect(versionLabel(page, "v1 · Draft")).toBeVisible();

  await page.getByRole("button", { name: "+ Add section" }).click();
  const added = page.getByRole("group", { name: "New section" });
  await added.getByLabel("Section title").fill("Rollout Plan");
  await page
    .getByRole("group", { name: "Rollout Plan" })
    .getByLabel("Guidance")
    .fill("Phases, flags, rollback.");
  // Unsaved changes: leaving asks first, and Cancel stays on the editor.
  await page.getByRole("link", { name: "Templates" }).first().click();
  const leave = page.getByRole("dialog", { name: "Leave without saving?" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Cancel" }).click();
  await expect(versionLabel(page, "v1 · Draft")).toBeVisible();

  // Every action is in reach on a phone too.
  await page.setViewportSize({ width: 360, height: 780 });
  for (const name of ["Discard draft", "Save draft", "Publish v1"]) {
    await expect(page.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  }
  await expectNoSidewaysScroll(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.getByRole("button", { name: "Publish v1" }).click();
  await expect(versionLabel(page, "v1 · Published")).toBeVisible();
  await expect(page.getByRole("group", { name: "Rollout Plan" })).toContainText("rollout_plan");

  await page.goto("/admin/templates");
  await familyAction(page, "Acme PRD", "Set as default");
  const family = (name: string) => prdTemplates(page).getByRole("listitem", { name, exact: true });
  await expect(family("Acme PRD")).toContainText("Default");
  await expect(family("Product Requirements Document")).not.toContainText("Default");

  const dialog = await openNewDocument(page);
  await expect(dialog.getByLabel("Template")).toHaveValue(/.+/);
  await expect(dialog.getByLabel("Template").locator("option:checked")).toHaveText(
    "Acme PRD · v1 (default)",
  );
  await dialog.getByLabel("Title").fill("Custom template doc");
  await dialog.getByRole("button", { name: "Create" }).click();
  await writeMyself(page);
  await expect(page.getByRole("textbox", { name: "Rollout Plan", exact: true })).toBeVisible();
  await expect(rail(page)).toContainText("0 of 13 written");

  // Other specs create PRDs from the built-in: put it back as the default.
  await page.goto("/admin/templates");
  await familyAction(page, "Product Requirements Document", "Set as default");
  await expect(family("Product Requirements Document")).toContainText("Default");
  await expect(family("Acme PRD")).not.toContainText("Default");
});

test("an admin creates a blank TSD template and new TSDs can use it", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.goto("/admin/templates");
  await page.getByRole("button", { name: "New template" }).click();
  const create = page.getByRole("dialog", { name: "New template" });
  await create.getByText("TSD", { exact: true }).click();
  await expect(create.getByRole("radio", { name: /^TSD/ })).toBeChecked();
  await create.getByLabel("Name").fill("Acme TSD");
  await expect(create.getByLabel("Start from")).toHaveValue("");
  await create.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Acme TSD");
  await expect(page.getByText("No sections yet.")).toBeVisible();

  // An empty draft can't be published.
  await page.getByRole("button", { name: "Publish v1" }).click();
  await expect(page.getByText("Add at least one section before publishing")).toBeVisible();

  await page.getByRole("button", { name: "+ Add section" }).click();
  await page
    .getByRole("group", { name: "New section" })
    .getByLabel("Section title")
    .fill("Runbook");
  await expect(page.getByText("No section collects requirements")).toBeVisible();

  // Guidance starts empty and is required at publish; the failing card says why.
  await page.getByRole("button", { name: "Publish v1" }).click();
  const runbook = page.getByRole("group", { name: "Runbook" });
  await expect(runbook).toContainText("Write guidance for the assistant");
  await runbook.getByLabel("Guidance").fill("Steps to operate and recover the service.");
  await page.getByRole("button", { name: "Publish v1" }).click();
  await expect(versionLabel(page, "v1 · Published")).toBeVisible();

  const dialog = await openNewDocument(page);
  await dialog.getByText("TSD", { exact: true }).click();
  await dialog.getByLabel("Template").selectOption({ label: "Acme TSD · v1" });
  await dialog.getByLabel("Title").fill("Blank template doc");
  await dialog.getByRole("button", { name: "Create" }).click();
  await writeMyself(page);
  await expect(page.getByRole("textbox", { name: "Runbook", exact: true })).toBeVisible();
  await expect(rail(page)).toContainText("0 of 1 written");
});

test("a document upgrades to the template's newer version without losing content", async ({
  browser,
}) => {
  const page = await signIn(browser, ADMIN);
  await page.goto("/admin/templates");
  await familyAction(page, "Product Requirements Document", "Duplicate…");
  await page.getByLabel("Name").fill("Upgrade PRD");
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  await page.getByRole("button", { name: "Publish v1" }).click();
  await expect(versionLabel(page, "v1 · Published")).toBeVisible();

  const create = await openNewDocument(page);
  await create.getByLabel("Template").selectOption({ label: "Upgrade PRD · v1" });
  await create.getByLabel("Title").fill("Refunds on v1");
  await create.getByRole("button", { name: "Create" }).click();
  await writeMyself(page);
  const risks = page.getByRole("textbox", { name: "Risks & Mitigations", exact: true });
  await risks.click();
  await page.keyboard.type("Refund fraud.");
  await expect(page.getByRole("status").filter({ hasText: /Sav/ })).toHaveText(/Saved/);
  const documentUrl = page.url();

  // v2 drops Risks & Mitigations and adds Rollout Plan.
  await page.goto("/admin/templates");
  await familyAction(page, "Upgrade PRD", "New version");
  await expect(versionLabel(page, "v2 · Draft")).toBeVisible();
  await page
    .getByRole("group", { name: "Risks & Mitigations" })
    .getByRole("button", { name: "Remove section" })
    .click();
  await page.getByRole("button", { name: "+ Add section" }).click();
  const added = page.getByRole("group", { name: "New section" });
  await added.getByLabel("Section title").fill("Rollout Plan");
  await page.getByRole("group", { name: "Rollout Plan" }).getByLabel("Guidance").fill("Phases.");
  await page.getByRole("button", { name: "Publish v2" }).click();
  await expect(versionLabel(page, "v2 · Published")).toBeVisible();

  await page.goto(documentUrl);
  await page.getByRole("button", { name: "Review upgrade" }).click();
  const dialog = page.getByRole("dialog", { name: "Upgrade template" });
  await expect(dialog).toContainText("v1 → v2");
  await expect(dialog).toContainText("Rollout Plan");
  await expect(dialog).toContainText("Risks & Mitigations · keeps its content");
  await dialog.getByRole("button", { name: "Upgrade to v2" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(page.getByRole("button", { name: "Review upgrade" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Rollout Plan", exact: true })).toBeVisible();
  const retired = page.getByRole("region", { name: "Risks", exact: true });
  await expect(retired).toContainText("Removed from template");
  await expect(retired).toContainText("Refund fraud.");
});

test("an admin adds the example BRD → PRD → TSD from the command palette", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await palette.getByRole("combobox").fill("example");
  await palette.getByRole("option", { name: "Add example documents" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Examples/);

  const documents = page.getByRole("region", { name: "Documents" });
  await expect(documents.getByRole("link")).toHaveCount(3);
  await documents.getByRole("link").filter({ hasText: "TSD" }).click();
  const trace = await openActivity(page, "trace");
  await expect(trace).toContainText("TR-001");
  await expect(trace).toContainText("FR-001");
  await trace.getByRole("button", { name: "Close activity" }).click();

  // Wide requirement tables scroll by themselves on a phone, not with the page.
  await expect(page.locator("article table").first()).toBeAttached();
  for (const width of [430, 390, 360]) {
    await page.setViewportSize({ width, height: 780 });
    await expect(page.getByRole("button", { name: "Send for review" })).toBeInViewport({
      ratio: 1,
    });
    await expectNoSidewaysScroll(page);
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // Other specs search and chat about refunds too: archive the examples so they don't match.
  await page
    .getByRole("link", { name: /^Examples/ })
    .first()
    .click();
  const collectionId = new URL(page.url()).pathname.split("/").at(-1);
  const archived = await page.request.post(`/api/v1/collections/${collectionId}/archive`, {
    headers: { origin: new URL(page.url()).origin },
  });
  expect(archived.status()).toBe(204);
});

test("an admin exports a template and imports the file under a new name", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.goto("/admin/templates");
  const downloading = page.waitForEvent("download");
  await familyAction(page, "Technical Specification Document", "Export");
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(
    "technical-specification-document-v1.jangka-template.json",
  );
  const path = await download.path();

  await page.getByLabel("Template file").setInputFiles(path);
  const dialog = page.getByRole("dialog", { name: "Import template" });
  await expect(dialog).toContainText("TSD template · 13 sections");
  // The file's name is taken: the server says so on the field.
  await dialog.getByRole("button", { name: "Import" }).click();
  await expect(dialog).toContainText("exists");
  await dialog.getByLabel("Name").fill("Imported TSD");
  await dialog.getByRole("button", { name: "Import" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toContainText("Imported TSD");
  await expect(versionLabel(page, "v1 · Draft")).toBeVisible();
  await expect(page.getByText("13 sections")).toBeVisible();

  // Not a template: explained in the dialog, nothing sent.
  await page.goto("/admin/templates");
  await page.getByLabel("Template file").setInputFiles({
    name: "notes.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"hello":"world"}'),
  });
  await expect(page.getByRole("dialog", { name: "Import template" })).toContainText(
    "Not a Jangka template file",
  );
});
