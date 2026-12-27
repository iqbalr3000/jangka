import { auditLogs, chatMessages, groups, interviewStates, sectionVersions } from "@jangka/db";
import { truncateAll } from "@jangka/db/testing";
import { createProvider, fakeResponses } from "@jangka/llm";
import { openAIStub, SECRET_KEY, type Stub, startStub } from "@jangka/llm/testing";
import { collectionSummary } from "@jangka/shared/access";
import { type AssistantEvent, assistantEvent, chatThread } from "@jangka/shared/assistant";
import { type DocNode, documentDetail, documentSummary, section } from "@jangka/shared/document";
import { builtinTemplates } from "@jangka/templates";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { RateLimiter } from "../src/lib/rate-limit";
import { saveState } from "../src/services/assistant";
import {
  buildApp,
  call,
  createUser,
  login,
  ORIGIN,
  setupInstance,
  type TestApp,
  testDatabase,
} from "./helpers";

const { db, pool } = testDatabase();
let stub: Stub;
beforeAll(async () => {
  stub = await startStub();
});
afterAll(async () => {
  await stub.close();
  await pool.end();
});

const template = builtinTemplates[0];
if (!template) throw new Error("PRD template missing");
const KEYS = template.sections.map((s) => s.key);

let app: TestApp;
let adminCookie: string;
let docId: string;

beforeEach(async () => {
  await truncateAll(pool);
  // Fake for most tests; "openai" goes to the stub (abort and error paths).
  app = buildApp(db, pool, {
    llm: (config) =>
      createProvider(
        config.kind === "openai" ? { ...config, baseUrl: `${stub.url}/v1`, maxRetries: 0 } : config,
      ),
  }).app;
  adminCookie = await setupInstance(app, db);
  docId = await createDoc();
});

async function createDoc(): Promise<string> {
  const res = await call(app, "POST", "/documents", {
    cookie: adminCookie,
    body: { title: "Refunds", collectionId: null, docType: "prd" },
  });
  return documentSummary.parse(await res.json()).id;
}

async function useFake() {
  const res = await call(app, "POST", "/admin/llm-providers", {
    cookie: adminCookie,
    body: { kind: "fake", label: "Fake", apiKey: "", defaultModel: "fake-small" },
  });
  expect(res.status).toBe(201);
}

async function useStubOpenAI(model: { context_length?: number } = {}) {
  stub.handle(openAIStub([{ id: "gpt-x", ...model }]));
  const res = await call(app, "POST", "/admin/llm-providers", {
    cookie: adminCookie,
    body: { kind: "openai", label: "OpenAI", apiKey: SECRET_KEY, defaultModel: "gpt-x" },
  });
  expect(res.status).toBe(201);
}

function post(path: string, body: unknown, signal?: AbortSignal, cookie = adminCookie) {
  return app.request(`/api/v1${path}`, {
    method: "POST",
    headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

/**
 * Parses an SSE response into validated assistant events. Stopping early cancels the body,
 * which is what @hono/node-server does when the client disconnects.
 */
async function* events(res: Response): AsyncGenerator<AssistantEvent> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    yield* frames();
  } finally {
    await reader.cancel().catch(() => {});
  }

  async function* frames(): AsyncGenerator<AssistantEvent> {
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let end = buffer.indexOf("\n\n");
      while (end !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = frame
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (data) yield assistantEvent.parse(JSON.parse(data));
        end = buffer.indexOf("\n\n");
      }
    }
  }
}

async function all(res: Response): Promise<AssistantEvent[]> {
  const list: AssistantEvent[] = [];
  for await (const event of events(res)) list.push(event);
  return list;
}

async function thread() {
  const res = await call(app, "GET", `/documents/${docId}/chat`, { cookie: adminCookie });
  return chatThread.parse(await res.json());
}

async function sectionsNow() {
  const res = await call(app, "GET", `/documents/${docId}`, { cookie: adminCookie });
  return documentDetail.parse(await res.json()).sections;
}

/** Moves the document where everyone may view it, and signs a plain member in. */
async function viewer(): Promise<string> {
  const platformRes = await call(app, "POST", "/collections", {
    cookie: adminCookie,
    body: { name: "Platform", parentId: null },
  });
  const platform = collectionSummary.parse(await platformRes.json()).id;
  const moved = await call(app, "POST", `/documents/${docId}/move`, {
    cookie: adminCookie,
    body: { collectionId: platform },
  });
  expect(moved.status).toBe(200);
  const [allUsers] = await db.select().from(groups).where(eq(groups.systemKey, "all_users"));
  await call(app, "PUT", "/admin/permissions", {
    cookie: adminCookie,
    body: { changes: [{ collectionId: platform, groupId: allUsers?.id, level: "view" }] },
  });
  await createUser(db, { name: "Rina", email: "rina@acme.co", password: "rina-password-123" });
  return login(app, "rina@acme.co", "rina-password-123");
}

const written = (text: string): DocNode => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

const coverageWith = (missing: string[]) => ({
  coverage: Object.fromEntries(KEYS.map((k) => [k, missing.includes(k) ? "missing" : "covered"])),
  notes: Object.fromEntries(KEYS.map((k) => [k, ""])),
  openQuestions: [],
  readyToDraft: true,
});

describe("chat", () => {
  it("needs a configured LLM", async () => {
    const res = await post(`/documents/${docId}/chat`, { message: "Hi" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: "llm_not_configured" } });
  });

  it("streams the reply, saves both messages with usage, and updates coverage", async () => {
    await useFake();
    const list = await all(
      await post(`/documents/${docId}/chat`, { message: "Refunds take 7 days" }),
    );
    expect(list[0]?.type).toBe("message_start");
    const text = list.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");
    expect(text).toContain("This is a fake reply");
    const types = list.map((e) => e.type);
    expect(types.indexOf("reply_done")).toBeGreaterThan(types.lastIndexOf("text"));
    expect(types.indexOf("coverage")).toBeGreaterThan(types.indexOf("reply_done"));
    expect(list.at(-1)?.type).toBe("done");

    const { messages, state } = await thread();
    expect(messages.map((m) => [m.role, m.kind])).toEqual([
      ["user", "chat"],
      ["assistant", "chat"],
    ]);
    expect(messages[0]?.author?.name).toBe("Ada Admin");
    expect(messages[1]?.content).toBe(text);
    expect(state?.sections).toHaveLength(12);
    expect(state?.readyToDraft).toBe(true);
    const [row] = await db.select().from(chatMessages).where(eq(chatMessages.role, "assistant"));
    expect(row).toMatchObject({ providerKind: "fake", model: "fake-small" });
    expect(row?.outputTokens).toBeGreaterThan(0);
  });

  it("lets viewers read the thread but not post", async () => {
    await useFake();
    const rina = await viewer();
    expect((await call(app, "GET", `/documents/${docId}/chat`, { cookie: rina })).status).toBe(200);
    expect((await post(`/documents/${docId}/chat`, { message: "x" }, undefined, rina)).status).toBe(
      403,
    );
  });

  it("allows one generation per document at a time", async () => {
    await useFake();
    const controller = new AbortController();
    const first = await post(
      `/documents/${docId}/chat`,
      { message: "[slow] tell me" },
      controller.signal,
    );
    const iterator = events(first);
    await iterator.next();
    const second = await post(`/documents/${docId}/chat`, { message: "again" });
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: { code: "generation_in_progress" } });
    // The refused request left no message and no audit row behind.
    const messages = await db.select({ content: chatMessages.content }).from(chatMessages);
    expect(messages.map((m) => m.content)).not.toContain("again");
    const chats = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.targetId, docId), eq(auditLogs.action, "assistant.chat")));
    expect(chats).toHaveLength(1);
    controller.abort();
    await iterator.return(undefined);
  });
});

describe("coverage after the reply", () => {
  const chunk = (content: string) => ({
    id: "c",
    object: "chat.completion.chunk",
    created: 1,
    model: "gpt-x",
    choices: [{ index: 0, delta: { content }, finish_reason: null }],
  });
  const completion = (content: unknown) => ({
    id: "c",
    object: "chat.completion",
    created: 1,
    model: "gpt-x",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: JSON.stringify(content) },
        finish_reason: "stop",
        logprobs: null,
      },
    ],
  });

  it("says so when the assessment fails, keeps the reply, and a retry fills it in", async () => {
    await useStubOpenAI();
    let assessmentWorks = false;
    stub.handle((req) => {
      const body = z.object({ stream: z.boolean().optional() }).parse(req.body);
      if (body.stream) return { sse: [{ data: chunk("Noted.") }], done: "[DONE]" };
      return assessmentWorks
        ? { json: completion(coverageWith([])) }
        : { status: 400, json: { error: { message: "unsupported", type: "invalid" } } };
    });

    const list = await all(await post(`/documents/${docId}/chat`, { message: "One" }));
    expect(list.map((e) => e.type)).toContain("coverage_failed");
    expect((await thread()).messages.at(-1)).toMatchObject({
      content: "Noted.",
      interrupted: false,
    });
    expect((await thread()).state).toBeNull();

    assessmentWorks = true;
    const retried = await post(`/documents/${docId}/coverage`, {});
    expect(retried.status).toBe(200);
    expect((await thread()).state?.sections.every((s) => s.coverage === "covered")).toBe(true);
  });

  it("only editors can assess coverage again", async () => {
    await useFake();
    const cookie = await viewer();
    expect((await call(app, "GET", `/documents/${docId}/chat`, { cookie })).status).toBe(200);

    const res = await call(app, "POST", `/documents/${docId}/coverage`, { cookie, body: {} });

    expect(res.status).toBe(403);
  });

  it("fits the conversation to the default model's context window", async () => {
    const prompts: string[] = [];
    const record = () =>
      stub.handle((req) => {
        const body = z.object({ stream: z.boolean().optional() }).parse(req.body);
        prompts.push(JSON.stringify(req.body));
        return body.stream
          ? { sse: [{ data: chunk("Noted.") }], done: "[DONE]" }
          : { json: completion(coverageWith([])) };
      });

    await useStubOpenAI({ context_length: 8_000 });
    record();
    await all(await post(`/documents/${docId}/chat`, { message: "The problem" }));
    for (const message of [`EARLY ${"x".repeat(7000)}`, "y".repeat(7000), "z".repeat(7000)]) {
      await all(await post(`/documents/${docId}/chat`, { message }));
    }
    prompts.length = 0;
    await all(await post(`/documents/${docId}/chat`, { message: `Latest ${"w".repeat(7000)}` }));

    expect(prompts[0]).toContain("Latest");
    expect(prompts[0]).toContain("The problem");
    expect(prompts[0]).not.toContain("EARLY");
  });

  it("releases the document at reply_done, and a stale assessment is not saved", async () => {
    await useStubOpenAI();
    let assessments = 0;
    stub.handle((req) => {
      const body = z.object({ stream: z.boolean().optional() }).parse(req.body);
      if (body.stream) return { sse: [{ data: chunk("Noted.") }], done: "[DONE]" };
      assessments++;
      // The first turn's assessment finishes after the second turn's.
      return assessments === 1
        ? { json: completion(coverageWith(KEYS)), delayMs: 500 }
        : { json: completion(coverageWith([])) };
    });

    const first = events(await post(`/documents/${docId}/chat`, { message: "One" }));
    const seen: AssistantEvent[] = [];
    for (;;) {
      const { value, done } = await first.next();
      if (done || !value) break;
      seen.push(value);
      if (value.type === "reply_done") break;
    }
    expect(seen.at(-1)?.type).toBe("reply_done");

    const second = await post(`/documents/${docId}/chat`, { message: "Two" });
    expect(second.status).toBe(200);
    const secondEvents = await all(second);
    expect(secondEvents.find((e) => e.type === "coverage")).toBeTruthy();

    const rest: AssistantEvent[] = [];
    for await (const event of first) rest.push(event);
    expect(rest.map((e) => e.type)).toEqual(["done"]);
    const { state } = await thread();
    expect(state?.sections.every((s) => s.coverage === "covered")).toBe(true);
  });
});

describe("abort and provider errors", () => {
  it("stopping mid-stream closes the provider request and keeps the partial reply as interrupted", async () => {
    await useStubOpenAI();
    stub.handle(() => ({
      hang: true,
      sse: [
        {
          data: {
            id: "c",
            object: "chat.completion.chunk",
            created: 1,
            model: "gpt-x",
            choices: [{ index: 0, delta: { content: "Partial" }, finish_reason: null }],
          },
        },
      ],
    }));
    const controller = new AbortController();
    const res = await post(`/documents/${docId}/chat`, { message: "Hi" }, controller.signal);
    for await (const event of events(res)) {
      if (event.type === "text") break;
    }
    controller.abort();

    await expect.poll(() => stub.closedEarly(), { timeout: 3000 }).toBeGreaterThan(0);
    await expect
      .poll(async () => (await thread()).messages.find((m) => m.role === "assistant"), {
        timeout: 3000,
      })
      .toMatchObject({ content: "Partial", interrupted: true });
    // The lock is released.
    stub.handle(() => ({ status: 500, json: { error: { message: "down" } } }));
    const again = await post(`/documents/${docId}/chat`, { message: "again" });
    expect(again.status).toBe(200);
    await all(again);
  });

  it("reports a provider failure as a normalized error event without the key", async () => {
    await useStubOpenAI();
    stub.handle(() => ({
      status: 401,
      json: { error: { message: `Incorrect API key provided: ${SECRET_KEY}` } },
    }));
    const res = await post(`/documents/${docId}/chat`, { message: "Hi" });
    const raw = await res.clone().text();
    expect(raw).not.toContain(SECRET_KEY);
    const list = await all(res);
    expect(list.at(-1)).toEqual({
      type: "error",
      code: "auth",
      message: "Key rejected by provider",
    });
  });
});

describe("draft", () => {
  it("refuses without coverage unless forced, then skips missing sections", async () => {
    await useFake();
    const refused = await post(`/documents/${docId}/draft`, {});
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "coverage_incomplete" } });

    const list = await all(await post(`/documents/${docId}/draft`, { force: true }));
    expect(list.filter((e) => e.type === "section_skipped")).toHaveLength(12);
    expect((await sectionsNow()).every((s) => s.completeness === "empty")).toBe(true);
  });

  describe("when the model stops early", () => {
    const choice = (delta: object, finish_reason: string | null) => ({
      id: "c",
      object: "chat.completion.chunk",
      created: 1,
      model: "gpt-x",
      choices: [{ index: 0, delta, finish_reason }],
    });

    beforeEach(async () => {
      await useStubOpenAI();
      await saveState(db, docId, {
        sections: KEYS.map((key) => ({ key, coverage: "covered" as const, note: "" })),
        openQuestions: [],
        readyToDraft: true,
        suggestions: [],
      });
      stub.handle(() => ({
        sse: [
          { data: choice({ content: "Refunds need approval from fin" }, null) },
          { data: choice({}, "length") },
        ],
        done: "[DONE]",
      }));
    });

    it("keeps the text but marks the section unfinished, then goes on", async () => {
      const list = await all(
        await post(`/documents/${docId}/draft`, { sections: ["overview", "problem"] }),
      );

      expect(list.filter((e) => e.type === "section_done")).toHaveLength(2);
      const overview = (await sectionsNow()).find((s) => s.key === "overview");
      expect(overview).toMatchObject({ completeness: "partial", cutOff: true });
    });

    it("goes on to the next section when nothing was written before the cut", async () => {
      stub.handle(() => ({ sse: [{ data: choice({}, "length") }], done: "[DONE]" }));

      const list = await all(
        await post(`/documents/${docId}/draft`, { sections: ["overview", "problem"] }),
      );

      expect(list.filter((e) => e.type === "section_skipped")).toEqual([
        { type: "section_skipped", key: "overview", reason: "cut_off" },
        { type: "section_skipped", key: "problem", reason: "cut_off" },
      ]);
      expect(list.at(-1)?.type).toBe("done");
      expect((await thread()).messages.at(-1)?.content).toContain(
        "Not written (the model stopped before any text): Overview, Problem Statement.",
      );
    });

    it("clears the mark once someone saves the section", async () => {
      await all(await post(`/documents/${docId}/draft`, { sections: ["overview"] }));
      const drafted = (await sectionsNow()).find((s) => s.key === "overview");
      if (!drafted) throw new Error("overview missing");

      await call(app, "PUT", `/documents/${docId}/sections/overview`, {
        cookie: adminCookie,
        body: { content: drafted.content, revision: drafted.revision },
      });

      expect((await sectionsNow()).find((s) => s.key === "overview")?.cutOff).toBe(false);
    });

    it("never offers a cut-off revision as a proposal", async () => {
      const list = await all(
        await post(`/documents/${docId}/sections/overview/revise`, { instruction: "Shorter" }),
      );

      expect(list.at(-1)).toMatchObject({ type: "error", code: "truncated" });
      expect(list.map((e) => e.type)).not.toContain("done");
    });
  });

  it("stores what a draft still misses until the section changes", async () => {
    await useFake();
    fakeResponses(coverageWith([]));
    await all(await post(`/documents/${docId}/chat`, { message: "Refunds" }));
    fakeResponses({ completeness: "partial", note: "Target and deadline" });

    await all(await post(`/documents/${docId}/draft`, { sections: ["goals"] }));
    const drafted = (await sectionsNow()).find((s) => s.key === "goals");
    expect(drafted).toMatchObject({
      completeness: "partial",
      completenessNote: "Target and deadline",
    });

    await call(app, "PUT", `/documents/${docId}/sections/goals`, {
      cookie: adminCookie,
      body: { content: drafted?.content, revision: drafted?.revision },
    });
    expect((await sectionsNow()).find((s) => s.key === "goals")?.completenessNote).toBe("");
  });

  describe("only the empty ones of the sections asked for", () => {
    const save = (key: string, text: string) =>
      call(app, "PUT", `/documents/${docId}/sections/${key}`, {
        cookie: adminCookie,
        body: { content: written(text), revision: 0 },
      });
    const contentOf = async (key: string) =>
      (await sectionsNow()).find((s) => s.key === key)?.content;

    beforeEach(async () => {
      await useFake();
      fakeResponses(coverageWith([]));
      await all(await post(`/documents/${docId}/chat`, { message: "Refunds" }));
    });

    it("keeps a section that already has text and sends its current state", async () => {
      await save("overview", "Mine");

      const list = await all(
        await post(`/documents/${docId}/draft`, {
          sections: ["overview", "problem"],
          onlyEmpty: true,
        }),
      );

      const kept = list.flatMap((e) => (e.type === "section_kept" ? [e.section] : []));
      expect(kept).toMatchObject([{ key: "overview", content: written("Mine") }]);
      const done = list.flatMap((e) => (e.type === "section_done" ? [e.section.key] : []));
      expect(done).toEqual(["problem"]);
      expect(await contentOf("overview")).toEqual(written("Mine"));
      expect((await thread()).messages.at(-1)?.content).toContain(
        "Kept what was written: Overview.",
      );
    });

    it("keeps text someone writes while earlier sections are being drafted", async () => {
      const res = await post(`/documents/${docId}/draft`, {
        sections: ["overview", "problem", "goals"],
        onlyEmpty: true,
      });

      const types: string[] = [];
      for await (const event of events(res)) {
        if (event.type === "section_start" && event.key === "overview")
          await save("goals", "Budi's");
        types.push(event.type);
      }

      expect(types).toContain("section_kept");
      expect(await contentOf("goals")).toEqual(written("Budi's"));
    });

    it("still replaces a written section when it is redrafted on purpose", async () => {
      await save("overview", "Mine");

      await all(await post(`/documents/${docId}/draft`, { sections: ["overview"] }));

      expect(await contentOf("overview")).not.toEqual(written("Mine"));
    });

    it("redrafts the revision the user agreed to replace, and keeps a newer one", async () => {
      await save("overview", "Mine");
      const redraft = (replaceRevision: number) =>
        post(`/documents/${docId}/draft`, { sections: ["overview"], replaceRevision });

      const stale = await all(await redraft(0));
      expect(stale.flatMap((e) => (e.type === "section_kept" ? [e.section] : []))).toMatchObject([
        { key: "overview", revision: 1 },
      ]);
      expect(await contentOf("overview")).toEqual(written("Mine"));

      await all(await redraft(1));
      expect(await contentOf("overview")).not.toEqual(written("Mine"));
    });

    it("rejects a revision that can't belong to one section", async () => {
      const res = await post(`/documents/${docId}/draft`, {
        sections: ["overview", "goals"],
        replaceRevision: 1,
      });
      expect(res.status).toBe(400);
    });
  });

  it("drafts empty sections as llm versions and leaves written ones alone", async () => {
    await useFake();
    fakeResponses(coverageWith(["risks"]));
    await all(await post(`/documents/${docId}/chat`, { message: "Refunds" }));
    const mine: DocNode = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Mine" }] }],
    };
    await call(app, "PUT", `/documents/${docId}/sections/overview`, {
      cookie: adminCookie,
      body: { content: mine, revision: 0 },
    });

    const list = await all(await post(`/documents/${docId}/draft`, {}));
    const done = list.flatMap((e) => (e.type === "section_done" ? [e.section.key] : []));
    expect(done).toHaveLength(10);
    expect(done).not.toContain("overview");
    expect(list).toContainEqual({
      type: "section_skipped",
      key: "risks",
      reason: "missing_coverage",
    });

    const sections = await sectionsNow();
    expect(sections.find((s) => s.key === "overview")?.content).toEqual(mine);
    expect(sections.find((s) => s.key === "problem")).toMatchObject({
      completeness: "complete",
      revision: 1,
    });
    const versions = await db
      .select()
      .from(sectionVersions)
      .where(eq(sectionVersions.source, "llm"));
    expect(versions).toHaveLength(10);

    const { messages } = await thread();
    expect(messages.at(-1)).toMatchObject({ kind: "draft", role: "assistant" });
    expect(messages.at(-1)?.content).toContain(
      "Skipped (not enough information yet): Risks & Mitigations",
    );
  });

  it("does not overwrite a section a human edited while it was being drafted", async () => {
    await useFake();
    fakeResponses(coverageWith([]));
    await all(await post(`/documents/${docId}/chat`, { message: "[slow] Refunds" }));
    const res = await post(`/documents/${docId}/draft`, { sections: ["problem"] });
    const iterator = events(res);
    for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
      if (next.value.type === "section_start") break;
    }
    const human: DocNode = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Human" }] }],
    };
    const put = await call(app, "PUT", `/documents/${docId}/sections/problem`, {
      cookie: adminCookie,
      body: { content: human, revision: 0 },
    });
    expect(put.status).toBe(200);
    const rest: AssistantEvent[] = [];
    for (let next = await iterator.next(); !next.done; next = await iterator.next())
      rest.push(next.value);
    const conflicts = rest.filter((event) => event.type === "section_conflict");
    expect(conflicts).toMatchObject([{ key: "problem", section: { content: human, revision: 1 } }]);
    expect((await sectionsNow()).find((s) => s.key === "problem")?.content).toEqual(human);
  }, 20_000);

  it("stops cleanly when the document is approved mid-run, keeping a summary", async () => {
    await useFake();
    fakeResponses(coverageWith([]));
    await all(await post(`/documents/${docId}/chat`, { message: "[slow] Refunds" }));
    const res = await post(`/documents/${docId}/draft`, { sections: ["problem"] });
    const iterator = events(res);
    for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
      if (next.value.type === "section_start") break;
    }
    for (const status of ["in_review", "approved"]) {
      const changed = await call(app, "POST", `/documents/${docId}/status`, {
        cookie: adminCookie,
        body: { status },
      });
      expect(changed.status).toBe(200);
    }
    const rest: AssistantEvent[] = [];
    for (let next = await iterator.next(); !next.done; next = await iterator.next())
      rest.push(next.value);
    expect(rest).toContainEqual(
      expect.objectContaining({ type: "error", code: "document_approved" }),
    );
    const [last] = await db.select().from(chatMessages).orderBy(desc(chatMessages.id)).limit(1);
    expect(last).toMatchObject({
      kind: "draft",
      interrupted: true,
      content: "Nothing was drafted.",
    });
  }, 20_000);
});

describe("revise", () => {
  it("streams a proposal without touching the section; accepting saves an llm version", async () => {
    await useFake();
    const list = await all(
      await post(`/documents/${docId}/sections/non_functional_requirements/revise`, {
        instruction: "Make every NFR measurable",
      }),
    );
    const proposal = list.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");
    expect(proposal.length).toBeGreaterThan(0);
    expect(
      list.every((e) => e.type !== "text" || e.sectionKey === "non_functional_requirements"),
    ).toBe(true);
    expect(
      (await sectionsNow()).find((s) => s.key === "non_functional_requirements")?.revision,
    ).toBe(0);

    const { messages } = await thread();
    expect(messages.map((m) => [m.role, m.kind, m.content])).toEqual([
      ["user", "revise", "@Non-Functional Requirements Make every NFR measurable"],
      [
        "assistant",
        "revise",
        "Proposed changes to Non-Functional Requirements. Review them in the document.",
      ],
    ]);

    const accepted: DocNode = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: proposal }] }],
    };
    const res = await call(app, "PUT", `/documents/${docId}/sections/non_functional_requirements`, {
      cookie: adminCookie,
      body: { content: accepted, revision: 0, source: "llm" },
    });
    expect(section.parse(await res.json()).revision).toBe(1);
    const [version] = await db.select().from(sectionVersions);
    expect(version?.source).toBe("llm");
  });
});

describe("updates from chat", () => {
  const text = (value: string): DocNode => ({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: value }] }],
  });
  const suggest = (suggestions: { key: string; reason: string }[]) => ({
    ...coverageWith([]),
    suggestions,
  });

  async function withContent(key: string, value: string) {
    const res = await call(app, "PUT", `/documents/${docId}/sections/${key}`, {
      cookie: adminCookie,
      body: { content: text(value), revision: 0 },
    });
    expect(res.status).toBe(200);
  }

  /** A chat turn whose assessment suggests updating `goals` and `non_functional_requirements`. */
  async function chatWithSuggestions() {
    await useFake();
    await withContent("goals", "Refunds within 5 days.");
    await withContent("non_functional_requirements", "p95 refund API < 500 ms.");
    fakeResponses(
      suggest([
        { key: "non_functional_requirements", reason: "Refund API must answer in 300 ms" },
        { key: "goals", reason: "Refunds now within 3 days" },
      ]),
    );
    await all(await post(`/documents/${docId}/chat`, { message: "Refunds must take 3 days now" }));
  }

  it("a chat turn saves the suggestions", async () => {
    await chatWithSuggestions();
    expect((await thread()).state?.suggestions).toEqual([
      { key: "non_functional_requirements", reason: "Refund API must answer in 300 ms" },
      { key: "goals", reason: "Refunds now within 3 days" },
    ]);
  });

  it("proposes updates in template order without touching the sections", async () => {
    await chatWithSuggestions();
    const list = await all(
      await post(`/documents/${docId}/propose-updates`, {
        sections: ["non_functional_requirements", "goals"],
      }),
    );
    const ready = list.flatMap((e) => (e.type === "proposal_ready" ? [e.sectionKey] : []));
    expect(ready).toEqual(["goals", "non_functional_requirements"]);
    const goalsText = list.flatMap((e) =>
      e.type === "text" && e.sectionKey === "goals" ? [e.delta] : [],
    );
    expect(goalsText.length).toBeGreaterThan(0);
    expect(list.at(-1)?.type).toBe("done");

    const sections = await sectionsNow();
    expect(sections.find((s) => s.key === "goals")?.revision).toBe(1);

    const { messages, state } = await thread();
    expect(state?.suggestions).toEqual([]);
    expect(messages.slice(-2).map((m) => [m.role, m.kind, m.content])).toEqual([
      ["user", "revise", "Update from chat: Goals & Success Metrics, Non-Functional Requirements"],
      [
        "assistant",
        "revise",
        "Proposed updates to Goals & Success Metrics, Non-Functional Requirements. Review them in the document.",
      ],
    ]);
    const [logged] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "assistant.propose_updates"));
    expect(logged?.metadata).toEqual({ sections: ["non_functional_requirements", "goals"] });
  });

  it("only updates sections the assistant suggested", async () => {
    await chatWithSuggestions();
    const res = await post(`/documents/${docId}/propose-updates`, { sections: ["risks"] });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "validation_failed" } });
  });

  it("is refused on approved documents and for viewers", async () => {
    await chatWithSuggestions();
    await createUser(db, { name: "Rina", email: "rina@acme.co", password: "rina-password-123" });
    const rina = await login(app, "rina@acme.co", "rina-password-123");
    const viewer = await post(
      `/documents/${docId}/propose-updates`,
      { sections: ["goals"] },
      undefined,
      rina,
    );
    expect([403, 404]).toContain(viewer.status);

    for (const status of ["in_review", "approved"]) {
      await call(app, "POST", `/documents/${docId}/status`, {
        cookie: adminCookie,
        body: { status },
      });
    }
    const res = await post(`/documents/${docId}/propose-updates`, { sections: ["goals"] });
    expect(res.status).toBe(409);
  });

  it("dismiss clears the suggestions", async () => {
    await chatWithSuggestions();
    const res = await call(app, "DELETE", `/documents/${docId}/chat/suggestions`, {
      cookie: adminCookie,
    });
    expect(res.status).toBe(204);
    expect((await thread()).state?.suggestions).toEqual([]);
    const [logged] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "assistant.dismiss_suggestions"));
    expect(logged).toBeTruthy();
  });

  it("a state saved before suggestions existed still loads", async () => {
    await useFake();
    const { suggestions: _none, ...legacy } = {
      sections: KEYS.map((key) => ({ key, coverage: "partial", note: "" })),
      openQuestions: [],
      readyToDraft: true,
      suggestions: [],
    };
    await db.insert(interviewStates).values({ documentId: docId, state: legacy });
    expect((await thread()).state?.suggestions).toEqual([]);
  });
});

describe("request limit", () => {
  it("caps LLM requests per user", async () => {
    app = buildApp(db, pool, { llmLimiter: new RateLimiter(2, 60_000) }).app;
    await useFake();
    for (let i = 0; i < 2; i++) {
      const ok = await post(`/documents/${docId}/chat`, { message: `Hi ${i}` });
      expect(ok.status).toBe(200);
      await ok.text();
    }
    const limited = await post(`/documents/${docId}/chat`, { message: "Again" });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ error: { code: "rate_limited" } });

    // Another user has their own allowance.
    await createUser(db, {
      name: "Rina",
      email: "rina@acme.co",
      password: "rina-password-123",
      admin: true,
    });
    const rina = await login(app, "rina@acme.co", "rina-password-123");
    const theirs = await post(`/documents/${docId}/chat`, { message: "Hello" }, undefined, rina);
    expect(theirs.status).toBe(200);
    await theirs.text();
  });
});
