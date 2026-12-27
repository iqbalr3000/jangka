import { expect, type Page, test } from "@playwright/test";
import {
  ADMIN,
  activity,
  composer,
  openActivity,
  openNewDocument,
  rail,
  send,
  signIn,
  writeMyself,
} from "../session";

const conversation = (page: Page) => page.getByRole("list", { name: "Conversation" });
const latestReply = (page: Page) => page.getByRole("region", { name: "Latest reply" });

async function newDocument(page: Page, title: string) {
  const dialog = await openNewDocument(page);
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByLabel("Document title")).toHaveValue(title);
}

test("interview, draft everything, revise one section via chat, stop a reply, send for review", async ({
  browser,
}) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Refund self-service");

  // The interview is the page: no panel or menu to open first.
  await expect(page.getByRole("heading", { name: /What problem/ })).toBeVisible();
  await expect(composer(page)).toBeFocused();
  await expect(rail(page)).toContainText("0 of 12 ready to draft");
  await expect(page.getByRole("button", { name: "Send for review" })).toHaveCount(0);

  await send(page, "Customers wait 7 days for refunds.");
  await expect(conversation(page)).toContainText("This is a fake reply");
  await expect(page.getByText("Ready to draft.")).toBeVisible();
  await expect(rail(page)).toContainText("12 of 12 ready to draft");
  await page.reload();
  await expect(rail(page)).toContainText("12 of 12 ready to draft");

  await page.getByRole("button", { name: "Draft 12 sections" }).click();
  await expect(rail(page)).toContainText("12 of 12 written", { timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Draft \d+ section/ })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Problem Statement", exact: true })).toContainText(
    "This is a fake reply",
  );
  await expect(latestReply(page)).toContainText("Drafted Overview");
  await latestReply(page).getByRole("button", { name: "Dismiss reply" }).click();
  await expect(latestReply(page)).toHaveCount(0);

  await composer(page).fill("@Non");
  await page.getByRole("option", { name: "Non-Functional Requirements" }).click();
  await composer(page).pressSequentially("Make every NFR measurable");
  await composer(page).press("ControlOrMeta+Enter");
  const proposal = page.getByRole("region", { name: "Proposed revision" });
  await expect(proposal.getByRole("button", { name: "Accept", exact: true })).toBeEnabled();
  await proposal.getByRole("button", { name: "Accept", exact: true }).click();
  const acceptedNote = page.getByRole("status").filter({ hasText: "Accepted" });
  await expect(acceptedNote).toBeVisible();
  await acceptedNote.getByRole("button", { name: "Undo" }).click();
  await expect(acceptedNote).toHaveCount(0);
  await expect(latestReply(page)).toContainText("Proposed changes to Non-Functional Requirements");

  await send(page, "[slow] Tell me more");
  await expect(latestReply(page)).toContainText("and more");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await latestReply(page).getByRole("button", { name: "Conversation" }).click();
  await expect(activity(page)).toContainText("(interrupted)");
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Send for review" }).click();
  await expect(page.getByRole("button", { name: "Status: In review" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve document" })).toBeVisible();
});

test("sending a message never accepts an open proposal; its own shortcut does", async ({
  browser,
}) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Proposal shortcuts");
  await writeMyself(page);
  const overview = page.getByRole("textbox", { name: "Overview", exact: true });
  await overview.click();
  await page.keyboard.type("Refunds take a week.");
  await expect(rail(page)).toContainText("1 of 12 written");

  await send(page, "@Overview Make it shorter");
  const proposal = page.getByRole("region", { name: "Proposed revision" });
  const accept = proposal.getByRole("button", { name: "Accept", exact: true });
  await expect(accept).toBeEnabled();
  const acceptedNote = page.getByRole("status").filter({ hasText: "Accepted" });

  await send(page, "What else is missing?");
  await expect(latestReply(page)).toContainText("This is a fake reply");
  await composer(page).press("Escape");
  await expect(proposal).toBeVisible();
  await expect(acceptedNote).toHaveCount(0);

  await proposal.focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(acceptedNote).toBeVisible();
  await expect(proposal).toHaveCount(0);
});

test("Esc in a proposal discards it without stopping the running reply", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Proposal escape");
  await writeMyself(page);
  await page.getByRole("textbox", { name: "Overview", exact: true }).click();
  await page.keyboard.type("Refunds take a week.");
  await expect(rail(page)).toContainText("1 of 12 written");
  await send(page, "@Overview Make it shorter");
  const proposal = page.getByRole("region", { name: "Proposed revision" });
  await expect(proposal.getByRole("button", { name: "Accept", exact: true })).toBeEnabled();

  await send(page, "[slow] Tell me more");
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeVisible();
  await proposal.focus();
  await page.keyboard.press("Escape");
  await expect(proposal).toHaveCount(0);

  await expect(stop).toHaveCount(0, { timeout: 20_000 });
  await openActivity(page, "chat");
  await expect(conversation(page)).toContainText("[slow] Tell me more");
  await expect(conversation(page)).not.toContainText("(interrupted)");
});

test("Redraft keeps a colleague's text the page hasn't shown yet", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Unseen edit");
  await send(page, "Customers wait 7 days for refunds.");
  await expect(page.getByText("Ready to draft.")).toBeVisible();
  await writeMyself(page);
  const overview = page.getByRole("textbox", { name: "Overview", exact: true });
  await overview.click();
  await page.keyboard.type("My first version.");
  await expect(rail(page)).toContainText("1 of 12 written");

  const documentPath = `/api/v1/documents/${page.url().split("/d/")[1]}`;
  const detail = await (await page.request.get(documentPath)).json();
  const { revision } = detail.sections.find((s: { key: string }) => s.key === "overview");
  const text = "A colleague's newer version.";
  const saved = await page.request.put(`${documentPath}/sections/overview`, {
    data: {
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
      revision,
    },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(saved.ok()).toBe(true);

  // Back from another tab: the data is fetched again, the open editor keeps what it shows.
  const refetched = page.waitForResponse((r) => new URL(r.url()).pathname === documentPath);
  await page.evaluate("window.dispatchEvent(new Event('visibilitychange'))");
  await refetched;
  await expect(overview).toContainText("My first version.");

  await page.getByRole("region", { name: "Overview", exact: true }).hover();
  await page.getByRole("button", { name: "Assistant actions for Overview" }).click();
  await page.getByRole("menuitem", { name: "Redraft this section…" }).click();
  await page.getByRole("button", { name: "Redraft", exact: true }).click();

  await expect(page.getByText("so it was kept")).toBeVisible();
  await expect(overview).toContainText(text);
});

test("the rail asks about a section without replacing typed text", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Typed notes");

  await rail(page)
    .getByRole("button", { name: /Overview/ })
    .click();
  await expect(composer(page)).toHaveValue("About Overview: ");
  await rail(page)
    .getByRole("button", { name: /Out of Scope/ })
    .click();
  await expect(composer(page)).toHaveValue("About Out of Scope: ");

  await composer(page).fill("Meeting notes nobody wants to type twice");
  await rail(page)
    .getByRole("button", { name: /Overview/ })
    .click();
  await expect(composer(page)).toHaveValue("Meeting notes nobody wants to type twice");
});

test("a failed coverage check says so and can be tried again", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Flaky coverage");

  await send(page, "[flaky] Customers wait 7 days for refunds.");
  const alert = page.getByRole("alert").filter({ hasText: "Coverage couldn't be checked." });
  await expect(alert).toContainText("Your messages are saved.");
  await page.reload();
  await expect(alert).toBeVisible();

  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Ready to draft.")).toBeVisible();
  await expect(alert).toHaveCount(0);
});

test("stopping the first reply isn't reported as a failed check", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Stopped early");

  await send(page, "[slow] Customers wait 7 days for refunds.");
  await expect(conversation(page)).toContainText("and more");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.reload();
  await expect(conversation(page)).toContainText("(interrupted)");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("an unfinished draft is marked; finishing it by hand and keeping it loses nothing", async ({
  browser,
}) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Cut off");
  await send(page, "[cut] Customers wait 7 days for refunds.");
  await page.getByRole("button", { name: "Draft 12 sections" }).click();
  await expect(rail(page)).toContainText("12 of 12 written", { timeout: 30_000 });

  const section = page.getByRole("region", { name: "Overview", exact: true });
  const goals = page.getByRole("region", { name: "Goals & Success Metrics", exact: true });
  await expect(section).toContainText("The AI stopped before finishing this section.");
  await expect(goals).toContainText("The AI stopped before finishing this section.");

  // Straight from typing to the button: the edit is saved, not replaced by the draft.
  await section.getByRole("textbox", { name: "Overview", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Finished by hand.");
  await section.getByRole("button", { name: "Keep as is" }).click();
  await expect(section).not.toContainText("The AI stopped");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Unchanged text can be kept too.
  await goals.getByRole("button", { name: "Keep as is" }).click();
  await expect(goals).not.toContainText("The AI stopped");

  await page.reload();
  await expect(section).toContainText("Finished by hand.");
  await expect(section).not.toContainText("The AI stopped");
  await expect(goals).not.toContainText("The AI stopped");
});

test("clearing the only written section keeps the editor open", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Cleared again");
  await writeMyself(page);
  const overview = page.getByRole("textbox", { name: "Overview", exact: true });
  await overview.click();
  await page.keyboard.type("First try.");
  await expect(rail(page)).toContainText("1 of 12 written");
  await page.reload();

  await overview.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await expect(rail(page)).toContainText("0 of 12 written");
  await expect(overview).toBeFocused();
});

test("a draft keeps text a co-author wrote after the page was opened", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Two authors");
  await send(page, "Customers wait 7 days for refunds.");
  await expect(page.getByText("Ready to draft.")).toBeVisible();

  const other = await signIn(browser, ADMIN);
  await other.goto(page.url());
  await writeMyself(other);
  await other.getByRole("textbox", { name: "Overview", exact: true }).click();
  await other.keyboard.type("Written by a colleague.");
  await expect(rail(other)).toContainText("1 of 12 written");

  await page.getByRole("button", { name: "Draft 12 sections" }).click();
  await expect(rail(page)).toContainText("12 of 12 written", { timeout: 30_000 });
  await expect(page.getByRole("textbox", { name: "Overview", exact: true })).toHaveText(
    "Written by a colleague.",
  );
  await expect(latestReply(page)).toContainText("Kept what was written: Overview.");
});

test("a draft keeps going while the user is on another page", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Background draft");

  // "[slow]" in the transcript makes the fake draft each section slowly.
  await send(page, "[slow] Customers wait 7 days for refunds.");
  await expect(page.getByText("Ready to draft.")).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Write it myself" }).click();
  await page.getByRole("heading", { name: "Overview" }).hover();
  await page.getByRole("button", { name: "Assistant actions for Overview" }).click();
  await page.getByRole("menuitem", { name: "Draft this section" }).click();
  await expect(rail(page)).toContainText("Drafting 1 of 1");

  // In-app navigation away and back: progress is still live, no reload needed.
  await page.getByRole("link", { name: "Home" }).click();
  await expect(page.getByLabel("Document title")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Overview", exact: true })).toContainText(
    "and more",
    { timeout: 15_000 },
  );
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
});

// The fake's assessment always suggests its last option: the last section with content.
test("the chat suggests updates to drafted sections; review one, dismiss another", async ({
  browser,
}) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Refund updates");

  // Nothing drafted yet: nothing to update.
  await send(page, "Customers wait 7 days for refunds.");
  await expect(page.getByText("Ready to draft.")).toBeVisible();
  const suggestions = page.getByRole("region", { name: "Suggested updates" });
  await expect(suggestions).toHaveCount(0);

  await page.getByRole("button", { name: "Draft 12 sections" }).click();
  await expect(rail(page)).toContainText("12 of 12 written", { timeout: 30_000 });

  await send(page, "Refunds must now finish within 3 days.");
  await expect(suggestions).toContainText("This may change 1 section");
  await expect(suggestions).toContainText("Open Questions");
  await suggestions.getByRole("button", { name: "Dismiss" }).click();
  await expect(suggestions).toHaveCount(0);
  await page.reload();
  await expect(composer(page)).toBeVisible();
  await expect(await openActivity(page, "chat")).toContainText("Refunds must now finish");
  await expect(suggestions).toHaveCount(0);

  await send(page, "Partial refunds are allowed too.");
  await suggestions.getByRole("button", { name: "Review updates" }).click();
  const proposal = page.getByRole("region", { name: "Proposed revision" });
  await expect(proposal).toContainText("From chat: Fake");
  await expect(proposal.getByRole("button", { name: "Accept", exact: true })).toBeEnabled();
  await proposal.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Accepted" })).toBeVisible();
  await expect(activity(page)).toContainText("Proposed updates to Open Questions");
  await expect(suggestions).toHaveCount(0);
});

test("Admin → Usage counts the assistant's calls", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await newDocument(page, "Usage check");
  // Enough turns to rank among the ten documents the page lists.
  for (const message of ["Refunds take 7 days.", "Only on the web.", "Finance approves."]) {
    await send(page, message);
    await expect(conversation(page)).toContainText(`This is a fake reply to: ${message}`);
    await expect(page.getByText("Ready to draft.")).toBeVisible();
  }

  await page.goto("/admin/usage");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Usage");
  await expect(page.getByRole("region", { name: "By model" })).toContainText("fake-small");
  const operations = page.getByRole("region", { name: "By operation" });
  await expect(operations).toContainText("Chat replies");
  await expect(operations).toContainText("Coverage assessment");
  await expect(page.getByRole("region", { name: "Top documents" })).toContainText("Usage check");

  // Day tooltips stay inside the chart, at both edges.
  const chart = page.locator("figure", { hasText: "Tokens per day" });
  const box = await chart.boundingBox();
  const days = chart.locator("[data-day]");
  for (const bar of [days.first(), days.last()]) {
    await bar.hover();
    const tip = await chart.locator("[data-chart-tooltip]").boundingBox();
    expect(box && tip).toBeTruthy();
    if (box && tip) {
      expect(tip.x).toBeGreaterThanOrEqual(box.x);
      expect(tip.x + tip.width).toBeLessThanOrEqual(box.x + box.width);
    }
  }
});
