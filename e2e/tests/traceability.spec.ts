import { expect, type Page, test } from "@playwright/test";
import {
  ADMIN,
  activity,
  composer,
  MEMBER,
  openActivity,
  openNewDocument,
  progress,
  send,
  signIn,
} from "../session";

async function newDocument(
  page: Page,
  input: { type: "BRD" | "PRD" | "TSD"; title: string; collection: string; source?: string },
) {
  const dialog = await openNewDocument(page);
  await dialog.getByText(input.type, { exact: true }).click();
  await expect(dialog.getByRole("radio", { name: new RegExp(`^${input.type}`) })).toBeChecked();
  await dialog.getByLabel("Title").fill(input.title);
  await dialog.getByLabel("Collection").selectOption({ label: input.collection });
  if (input.source)
    await dialog.getByLabel(/Source document/).selectOption({ label: input.source });
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByLabel("Document title")).toHaveValue(input.title);
}

test("BRD → PRD → TSD chain with linked requirements; restricted BRD for a member", async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const admin = await signIn(browser, ADMIN);

  // BRD in the admin's Personal collection: the member can't see it.
  await newDocument(admin, { type: "BRD", title: "Refund BRD", collection: "Personal" });
  await send(admin, "Refunds take 7 days.");
  await admin.getByRole("button", { name: "Draft 13 sections" }).click();
  await expect(progress(admin, "13 of 13 written")).toBeVisible({ timeout: 30_000 });
  await expect(await openActivity(admin, "trace")).toContainText("BR-001");

  // PRD from the BRD, in Platform (the member can view it since the access spec).
  await newDocument(admin, {
    type: "PRD",
    title: "Refund PRD",
    collection: "Platform",
    source: "BRD · Refund BRD",
  });
  // One primary button: the source until the user types, then Send.
  const fromSource = admin.getByRole("button", { name: "Draft from Refund BRD" });
  const sendButton = admin.getByRole("button", { name: "Send", exact: true });
  await expect(fromSource).toHaveAttribute("data-variant", "default");
  await expect(sendButton).toHaveAttribute("data-variant", "outline");
  await composer(admin).fill("Only for web");
  await expect(fromSource).toHaveAttribute("data-variant", "outline");
  await expect(sendButton).toHaveAttribute("data-variant", "default");
  await composer(admin).fill("");
  await fromSource.click();
  await expect(progress(admin, "12 of 12 written")).toBeVisible({ timeout: 30_000 });
  await expect(admin.getByRole("link", { name: /↑ BRD · Refund BRD/ })).toBeVisible();
  await openActivity(admin, "trace");
  const fr = activity(admin)
    .getByRole("listitem")
    .filter({ hasText: /^FR-001/ });
  await expect(fr.getByRole("link", { name: "BR-001" })).toBeVisible();
  const prdUrl = admin.url();

  await newDocument(admin, {
    type: "TSD",
    title: "Refund TSD",
    collection: "Platform",
    source: "PRD · Refund PRD",
  });
  await admin.getByRole("button", { name: "Draft from Refund PRD" }).click();
  await expect(progress(admin, "13 of 13 written")).toBeVisible({ timeout: 30_000 });
  await openActivity(admin, "trace");
  const tr = activity(admin)
    .getByRole("listitem")
    .filter({ hasText: /^TR-001/ });
  await expect(tr.getByRole("link", { name: "FR-001" })).toBeVisible();

  // The PRD now shows TR-001 downstream of FR-001.
  await admin.goto(prdUrl);
  await openActivity(admin, "trace");
  await expect(fr.getByRole("link", { name: "TR-001" })).toBeVisible();

  // Codes in the text are chips: hover explains, click opens the Trace tab on the requirement.
  const frTable = admin.getByRole("textbox", { name: "Functional Requirements", exact: true });
  const upstreamChip = frTable.locator('[data-req="BR-001"]').first();
  await upstreamChip.hover();
  await expect(admin.getByRole("tooltip")).toContainText("↑ BR-001");
  await expect(admin.getByRole("tooltip")).toContainText("Refund BRD");
  await activity(admin).getByRole("button", { name: "Close activity" }).click();
  await frTable.locator('[data-req="FR-001"]').first().click();
  await expect(activity(admin).getByRole("tab", { name: "Trace" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(fr).toBeInViewport();

  // The member sees the PRD but not the BRD it came from.
  const member = await signIn(browser, MEMBER);
  await member.goto(prdUrl);
  await expect(member.getByText("You have view access.")).toBeVisible();
  await expect(member.getByText("Restricted document").first()).toBeVisible();
  await expect(member.locator("body")).not.toContainText("Refund BRD");
  const memberTrace = await openActivity(member, "trace");
  await expect(memberTrace).toContainText("Restricted document");
  await expect(memberTrace).not.toContainText("Refund BRD");
  await expect(memberTrace.getByRole("link", { name: "BR-001" })).toHaveCount(0);
  // The restricted upstream chip shows only the code already in the text: no requirement or title.
  const memberChip = member
    .getByRole("textbox", { name: "Functional Requirements", exact: true })
    .locator('[data-req="BR-001"]')
    .first();
  await expect(memberChip).toHaveClass(/req-chip-restricted/);
  await memberChip.hover();
  const tooltip = member.getByRole("tooltip");
  await expect(tooltip).toHaveText("↑ BR-001 Restricted document");
  await expect(tooltip).not.toContainText("Refund BRD");
});
