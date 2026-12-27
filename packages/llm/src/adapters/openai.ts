import OpenAI from "openai";
import { Stream } from "openai/core/streaming";
import { z } from "zod";
import { fromHttp, LLMError, toLLMError } from "../errors";
import {
  extractJson,
  generateWithRetry,
  parseJson,
  schemaInstruction,
  stripNullOptionals,
  toOpenAIStrict,
} from "../structured";
import type {
  ChatRequest,
  JsonSchema,
  LLMProvider,
  ModelInfo,
  ProviderConfig,
  StreamEvent,
} from "../types";

const OPENROUTER_URL = "https://openrouter.ai/api/v1";

// OpenRouter adds `name` / `context_length`; plain OpenAI-compatible servers may omit them.
const modelEntry = z.object({
  id: z.string(),
  name: z.string().optional(),
  context_length: z.number().optional(),
});

function classify(error: unknown): LLMError | undefined {
  if (error instanceof OpenAI.APIUserAbortError) return new LLMError("aborted");
  if (error instanceof OpenAI.APIError) return fromHttp(error.status, error.message, error.headers);
  return undefined;
}

function unfinished(finishReason: string | null | undefined): LLMError | undefined {
  if (finishReason === "length") return new LLMError("truncated");
  if (finishReason === "content_filter") return new LLMError("refused");
  return undefined;
}

/**
 * The SDK swallows the closing `[DONE]`, the only sign of a complete answer from compatible servers
 * that send no finish_reason.
 */
function watchDone(response: Response): { response: Response; sawDone: () => boolean } {
  const decoder = new TextDecoder();
  let tail = "\n";
  let done = false;
  const watcher = new TransformStream<Uint8Array, Uint8Array>({
    transform(bytes, controller) {
      tail += decoder.decode(bytes, { stream: true });
      done ||= /[\r\n]data: ?\[DONE\]/.test(tail);
      tail = tail.slice(-16);
      controller.enqueue(bytes);
    },
  });

  return {
    response: new Response(response.body?.pipeThrough(watcher), response),
    sawDone: () => done,
  };
}

function contentOf(completion: OpenAI.Chat.Completions.ChatCompletion): string {
  const choice = completion.choices[0];
  const failure = choice?.message.refusal
    ? new LLMError("refused")
    : unfinished(choice?.finish_reason);
  if (failure) throw failure;

  return choice?.message.content ?? "";
}

/** OpenAI, OpenRouter, and any OpenAI-compatible endpoint (Ollama, vLLM, gateways). */
export function openAICompatibleProvider(config: ProviderConfig): LLMProvider {
  const openRouter = config.kind === "openrouter";
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseUrl ?? (openRouter ? OPENROUTER_URL : undefined),
    maxRetries: config.maxRetries ?? 2,
  });

  const base = (req: ChatRequest) => ({
    model: req.model,
    messages: [
      ...(req.system !== undefined ? [{ role: "system" as const, content: req.system }] : []),
      ...req.messages,
    ],
    ...(req.temperature !== undefined && { temperature: req.temperature }),
    // OpenAI replaced max_tokens; most compatible servers still only know max_tokens.
    ...(req.maxTokens !== undefined &&
      (config.kind === "openai" && !config.baseUrl
        ? { max_completion_tokens: req.maxTokens }
        : { max_tokens: req.maxTokens })),
  });

  function reportUsage(
    req: ChatRequest,
    usage: { prompt_tokens: number; completion_tokens: number } | undefined,
  ) {
    if (usage) {
      req.onUsage?.({ inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens });
    }
  }

  async function objectAttempt(req: ChatRequest, schema: JsonSchema, signal?: AbortSignal) {
    try {
      const completion = await client.chat.completions.create(
        {
          ...base(req),
          response_format: {
            type: "json_schema",
            json_schema: { name: "response", strict: true, schema: toOpenAIStrict(schema) },
          },
        },
        { signal },
      );
      reportUsage(req, completion.usage);
      return stripNullOptionals(parseJson(contentOf(completion)), schema);
    } catch (error) {
      // Some OpenRouter models reject response_format: fall back to the schema in the prompt.
      if (!(openRouter && error instanceof OpenAI.APIError && error.status === 400)) {
        throw toLLMError(error, signal, classify);
      }
    }
    try {
      const system = [req.system, schemaInstruction(schema)].filter(Boolean).join("\n\n");
      const completion = await client.chat.completions.create(base({ ...req, system }), {
        signal,
      });
      reportUsage(req, completion.usage);
      return extractJson(contentOf(completion));
    } catch (error) {
      throw toLLMError(error, signal, classify);
    }
  }

  return {
    async *streamText(req, signal): AsyncIterable<StreamEvent> {
      const usage = { inputTokens: 0, outputTokens: 0 };
      let finishReason: string | null = null;

      try {
        const request = new AbortController();
        const raw = await client.chat.completions
          .create(
            { ...base(req), stream: true, stream_options: { include_usage: true } },
            { signal: signal ? AbortSignal.any([signal, request.signal]) : request.signal },
          )
          .asResponse();
        const { response, sawDone } = watchDone(raw);
        const stream = Stream.fromSSEResponse<OpenAI.Chat.Completions.ChatCompletionChunk>(
          response,
          request,
        );
        for await (const chunk of stream) {
          const delta = chunk.choices[0]?.delta.content;
          if (delta) yield { type: "text", delta };
          finishReason = chunk.choices[0]?.finish_reason || finishReason;
          if (chunk.usage) {
            usage.inputTokens = chunk.usage.prompt_tokens;
            usage.outputTokens = chunk.usage.completion_tokens;
          }
        }
        // SDK streams end quietly when aborted or disconnected instead of throwing.
        const cutShort =
          finishReason === null && !sawDone()
            ? new LLMError("truncated")
            : unfinished(finishReason);
        const error = signal?.aborted ? new LLMError("aborted") : cutShort;
        yield error ? { type: "error", error, usage } : { type: "done", usage };
      } catch (error) {
        yield { type: "error", error: toLLMError(error, signal, classify), usage };
      }
    },

    generateObject(req, schema, signal) {
      return generateWithRetry(objectAttempt, req, schema, signal);
    },

    async testConnection(signal) {
      try {
        // OpenRouter's model list is public; /key is the cheapest call that checks the key.
        if (openRouter) await client.get("/key", { signal });
        else await client.models.list({ signal });
      } catch (error) {
        throw toLLMError(error, signal, classify);
      }
    },

    async listModels(signal) {
      try {
        const models: ModelInfo[] = [];
        for await (const raw of client.models.list({ signal })) {
          const parsed = modelEntry.safeParse(raw);
          if (!parsed.success) continue;
          const { id, name, context_length } = parsed.data;
          models.push({
            id,
            label: name ?? id,
            ...(context_length !== undefined && { contextWindow: context_length }),
          });
        }
        return models.sort((a, b) => a.id.localeCompare(b.id));
      } catch (error) {
        throw toLLMError(error, signal, classify);
      }
    },
  };
}
