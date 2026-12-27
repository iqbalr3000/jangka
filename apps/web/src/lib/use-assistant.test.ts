import type { AssistantEvent } from "@jangka/shared/assistant";
import type { Section } from "@jangka/shared/document";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAssistantStore } from "./use-assistant";

type FakeStream = {
  path: string;
  body: unknown;
  signal: AbortSignal;
  emit: (event: AssistantEvent) => void;
  end: () => void;
};

// The real module listens on `window`; these tests run in Node.
vi.mock("./connection", () => ({ reportRequest: () => {} }));

// Each run opens a stream the test drives by hand; aborting rejects it like fetch does.
const { streams } = vi.hoisted(() => ({ streams: [] as FakeStream[] }));
vi.mock("./assistant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./assistant")>()),
  streamAssistant: (
    path: string,
    body: unknown,
    { signal, onEvent }: { signal: AbortSignal; onEvent: (event: AssistantEvent) => void },
  ) =>
    new Promise<void>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      streams.push({ path, body, signal, emit: onEvent, end: resolve });
    }),
}));

function stream(index: number): FakeStream {
  const found = streams[index];
  if (!found) throw new Error(`stream ${index} not opened`);
  return found;
}

const coverage: AssistantEvent = {
  type: "coverage",
  state: { sections: [], openQuestions: [], readyToDraft: false, suggestions: [] },
};

const saved = (key: string, revision: number): Section => ({
  key,
  title: key,
  required: true,
  expectsDiagram: null,
  position: 0,
  content: { type: "doc", content: [] },
  completeness: "complete",
  completenessNote: "",
  cutOff: false,
  question: null,
  revision,
  updatedAt: "2026-12-27T00:00:00.000Z",
  updatedBy: null,
  retired: false,
});

let store: ReturnType<typeof createAssistantStore>;
const state = () => store.getSnapshot();

beforeEach(() => {
  streams.length = 0;
  store = createAssistantStore("doc-1", new QueryClient());
});

describe("chat", () => {
  it("frees the composer at reply_done while coverage is still assessed", async () => {
    store.actions.sendChat("Refunds take too long");
    stream(0).emit({ type: "message_start", messageId: "m1" });
    stream(0).emit({ type: "text", delta: "Which refunds?" });
    expect(state()).toMatchObject({ running: "chat", reply: "Which refunds?" });

    stream(0).emit({ type: "reply_done", messageId: "m1" });
    expect(state()).toMatchObject({ running: null, coverageUpdating: true });

    stream(0).emit(coverage);
    stream(0).end();
    await vi.waitFor(() => expect(state().coverageUpdating).toBe(false));
  });

  it("ignores a second message while a reply is still streaming", () => {
    store.actions.sendChat("First");
    store.actions.sendChat("Second");
    expect(streams).toHaveLength(1);
  });

  it("a message sent during coverage replaces that stream, and the old one can't reset the new turn", async () => {
    store.actions.sendChat("First");
    stream(0).emit({ type: "message_start", messageId: "m1" });
    stream(0).emit({ type: "reply_done", messageId: "m1" });

    store.actions.sendChat("Second");
    expect(stream(0).signal.aborted).toBe(true);
    expect(streams).toHaveLength(2);

    // The aborted stream's cleanup runs after the new turn started.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state()).toMatchObject({
      running: "chat",
      pendingUser: "Second",
      coverageUpdating: false,
    });
  });

  it("reports a failed coverage check until the next message", async () => {
    store.actions.sendChat("First");
    stream(0).emit({ type: "reply_done", messageId: "m1" });
    stream(0).emit({ type: "coverage_failed", message: "The provider is overloaded." });
    stream(0).end();
    await vi.waitFor(() => expect(state().coverageUpdating).toBe(false));
    expect(state().coverageError).toBe("The provider is overloaded.");

    store.actions.sendChat("Second");
    expect(state().coverageError).toBeNull();
  });

  it("keeps a stopped reply's text until the saved copy arrives", async () => {
    store.actions.sendChat("Explain the flow");
    stream(0).emit({ type: "message_start", messageId: "m1" });
    stream(0).emit({ type: "text", delta: "First the user" });
    store.actions.stop();
    await vi.waitFor(() => expect(state().running).toBeNull());
    expect(state().stopped).toEqual({ id: "m1", content: "First the user" });
  });
});

describe("draft", () => {
  it("a retry still protects sections written since the first try", async () => {
    store.actions.draftSections({ mode: "empty", targets: ["overview", "goals"] });
    expect(stream(0).body).toMatchObject({ sections: ["overview", "goals"], onlyEmpty: true });
    stream(0).emit({ type: "error", code: "provider_down", message: "Down" });
    stream(0).end();
    await vi.waitFor(() => expect(state().notice?.retry).toBeDefined());

    state().notice?.retry?.();

    expect(stream(1).body).toMatchObject({ onlyEmpty: true });
  });

  it("a redraft, and its retry, replace only the text the user agreed to replace", async () => {
    store.actions.redraftSection({ key: "goals", revision: 3 });
    expect(stream(0).body).toEqual({ sections: ["goals"], replaceRevision: 3, force: true });
    stream(0).emit({ type: "error", code: "provider_down", message: "Down" });
    stream(0).end();
    await vi.waitFor(() => expect(state().notice?.retry).toBeDefined());

    state().notice?.retry?.();

    expect(stream(1).body).toEqual({ sections: ["goals"], replaceRevision: 3, force: true });
  });

  it("says so when a redraft kept text that changed since", () => {
    store.actions.redraftSection({ key: "goals", revision: 3 });
    stream(0).emit({ type: "section_kept", section: saved("goals", 4) });
    expect(state().notice?.message).toContain("changed");
  });

  it("shows the text that was kept when someone edits during a draft", async () => {
    const client = new QueryClient();
    client.setQueryData(["documents", "doc-1"], { sections: [saved("goals", 0)] });
    store = createAssistantStore("doc-1", client);
    store.actions.draftSections({ mode: "empty", targets: ["goals"] });

    stream(0).emit({ type: "section_start", key: "goals" });
    stream(0).emit({ type: "section_conflict", key: "goals", section: saved("goals", 1) });

    expect(client.getQueryData(["documents", "doc-1"])).toEqual({ sections: [saved("goals", 1)] });
    expect(state().streaming).toEqual({});
    await vi.waitFor(() => expect(state().generations.goals).toBe(1));
  });

  describe("when the page's data is newer than what the editor shows", () => {
    beforeEach(() => {
      const client = new QueryClient();
      client.setQueryData(["documents", "doc-1"], { sections: [saved("goals", 4)] });
      store = createAssistantStore("doc-1", client);
    });
    const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));

    it("a redraft replaces only the text the editor shows", () => {
      store.actions.registerEditor("goals", () => ({ revision: 3, unsaved: false }));

      store.actions.redraftSection(saved("goals", 4));

      expect(stream(0).body).toMatchObject({ replaceRevision: 3 });
    });

    it("kept text replaces the older text in the editor", async () => {
      store.actions.registerEditor("goals", () => ({ revision: 3, unsaved: false }));
      store.actions.draftSections({ mode: "empty", targets: ["goals"] });

      stream(0).emit({ type: "section_kept", section: saved("goals", 4) });

      await vi.waitFor(() => expect(state().generations.goals).toBe(1));
    });

    it("kept text never replaces edits that aren't saved yet", async () => {
      store.actions.registerEditor("goals", () => ({ revision: 3, unsaved: true }));
      store.actions.draftSections({ mode: "empty", targets: ["goals"] });

      stream(0).emit({ type: "section_kept", section: saved("goals", 4) });

      await nextTick();
      expect(state().generations.goals).toBeUndefined();
    });

    it("a closed editor doesn't unregister the one that replaced it", () => {
      const closeOld = store.actions.registerEditor("goals", () => ({
        revision: 2,
        unsaved: false,
      }));
      store.actions.registerEditor("goals", () => ({ revision: 3, unsaved: false }));
      closeOld();

      store.actions.redraftSection(saved("goals", 4));

      expect(stream(0).body).toMatchObject({ replaceRevision: 3 });
    });
  });

  it("a section that ends without text leaves no preview behind", () => {
    store.actions.draftSections({ mode: "empty", targets: ["overview", "goals"] });
    stream(0).emit({ type: "section_start", key: "overview" });
    stream(0).emit({ type: "section_skipped", key: "overview", reason: "cut_off" });
    expect(state().streaming).toEqual({});
    expect(state().draft).toMatchObject({ current: null, finished: ["overview"] });
  });
});

describe("retrying coverage", () => {
  const assessed = (key: string) => ({
    sections: [{ key, coverage: "covered" as const, note: "" }],
    openQuestions: [],
    readyToDraft: true,
    suggestions: [],
  });

  it("a late result can't replace what a newer message started", async () => {
    let answer: (response: Response) => void = () => {};
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => (answer = resolve)));
    const client = new QueryClient();
    client.setQueryData(["documents", "doc-1", "chat"], { messages: [], state: assessed("new") });
    store = createAssistantStore("doc-1", client);

    const retry = store.actions.retryCoverage();
    store.actions.sendChat("Newer");
    answer(Response.json(assessed("old")));
    await retry;
    vi.unstubAllGlobals();

    expect(client.getQueryData(["documents", "doc-1", "chat"])).toMatchObject({
      state: assessed("new"),
    });
    expect(state()).toMatchObject({ running: "chat", coverageError: null });
  });
});

describe("revise", () => {
  it("a stopped revision leaves no half proposal behind", async () => {
    store.actions.revise("goals", "Make the goals measurable");
    stream(0).emit({ type: "text", delta: "| ID |", sectionKey: "goals" });
    expect(state().proposals.goals).toMatchObject({ status: "streaming", markdown: "| ID |" });

    store.actions.stop();
    await vi.waitFor(() => expect(state().running).toBeNull());
    expect(state().proposals).toEqual({});
  });

  it("keeps a finished proposal for the user to accept", async () => {
    store.actions.revise("goals", "Make the goals measurable");
    stream(0).emit({ type: "text", delta: "Draft", sectionKey: "goals" });
    stream(0).emit({ type: "proposal", sectionKey: "goals", markdown: "Fixed draft" });
    stream(0).emit({ type: "done", usage: { inputTokens: 1, outputTokens: 1 } });
    stream(0).end();
    await vi.waitFor(() => expect(state().running).toBeNull());
    expect(state().proposals.goals).toMatchObject({ status: "ready", markdown: "Fixed draft" });
  });
});

describe("updates from chat", () => {
  const suggestions = [
    { key: "goals", reason: "Refunds now within 3 days" },
    { key: "non_functional_requirements", reason: "Refund API in 300 ms" },
  ];

  it("streams one proposal per section and marks each ready with its final text", async () => {
    store.actions.proposeUpdates(suggestions);
    expect(stream(0).path).toBe("/documents/doc-1/propose-updates");
    stream(0).emit({ type: "text", delta: "Refunds within ", sectionKey: "goals" });
    stream(0).emit({ type: "text", delta: "3 days.", sectionKey: "goals" });
    expect(state().proposals.goals).toEqual({
      instruction: "From chat: Refunds now within 3 days",
      markdown: "Refunds within 3 days.",
      status: "streaming",
    });

    stream(0).emit({
      type: "proposal_ready",
      sectionKey: "goals",
      markdown: "Refunds within 3 days.",
    });
    stream(0).emit({
      type: "text",
      delta: "p95 < 300 ms",
      sectionKey: "non_functional_requirements",
    });
    expect(state().proposals.goals?.status).toBe("ready");
    expect(state().proposals.non_functional_requirements?.status).toBe("streaming");
  });

  it("a stop keeps the finished proposals only", async () => {
    store.actions.proposeUpdates(suggestions);
    stream(0).emit({ type: "text", delta: "Refunds within 3 days.", sectionKey: "goals" });
    stream(0).emit({
      type: "proposal_ready",
      sectionKey: "goals",
      markdown: "Refunds within 3 days.",
    });
    stream(0).emit({ type: "text", delta: "p95", sectionKey: "non_functional_requirements" });
    store.actions.stop();
    await vi.waitFor(() => expect(state().running).toBeNull());
    expect(Object.keys(state().proposals)).toEqual(["goals"]);
  });

  it("retry asks only for the sections that weren't finished", async () => {
    store.actions.proposeUpdates(suggestions);
    stream(0).emit({ type: "proposal_ready", sectionKey: "goals", markdown: "Done." });
    stream(0).emit({ type: "error", code: "provider_error", message: "Overloaded" });
    stream(0).end();
    await vi.waitFor(() => expect(state().notice?.retry).toBeDefined());
    state().notice?.retry?.();
    expect(stream(1).body).toEqual({ sections: ["non_functional_requirements"] });
  });
});
