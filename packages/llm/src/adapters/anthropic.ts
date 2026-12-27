import Anthropic from "@anthropic-ai/sdk";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import type { z } from "zod";
import { fromHttp, LLMError, toLLMError } from "../errors";
import { generateWithRetry, parseJson } from "../structured";
import type {
  ChatRequest,
  JsonSchema,
  LLMProvider,
  ModelInfo,
  ProviderConfig,
  StreamEvent,
} from "../types";

// Thinking counts toward the limit. Above ~21k the SDK refuses requests that don't stream.
const STREAM_MAX_TOKENS = 32_000;
const OBJECT_MAX_TOKENS = 16_000;

function classify(error: unknown): LLMError | undefined {
  if (error instanceof Anthropic.APIUserAbortError) return new LLMError("aborted");
  if (error instanceof Anthropic.APIError)
    return fromHttp(error.status, error.message, error.headers);
  return undefined;
}

function unfinished(stopReason: string | null): LLMError | undefined {
  if (stopReason === "max_tokens" || stopReason === "model_context_window_exceeded") {
    return new LLMError("truncated");
  }
  if (stopReason === "refusal") return new LLMError("refused");
  return undefined;
}

export function anthropicProvider(config: ProviderConfig): LLMProvider {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl ?? undefined,
    maxRetries: config.maxRetries ?? 2,
  });

  const base = (req: ChatRequest, defaultMaxTokens: number) => ({
    model: req.model,
    max_tokens: req.maxTokens ?? defaultMaxTokens,
    messages: req.messages,
    ...(req.system !== undefined && { system: req.system }),
    ...(req.temperature !== undefined && { temperature: req.temperature }),
  });

  async function objectAttempt(req: ChatRequest, schema: JsonSchema, signal?: AbortSignal) {
    try {
      const message = await client.messages.create(
        {
          ...base(req, OBJECT_MAX_TOKENS),
          output_config: { format: { type: "json_schema", schema: transformJSONSchema(schema) } },
        },
        { signal },
      );
      req.onUsage?.({
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      });

      const failure = unfinished(message.stop_reason);
      if (failure) throw failure;

      const block = message.content.find((b) => b.type === "text");
      return parseJson(block?.text ?? "");
    } catch (error) {
      throw toLLMError(error, signal, classify);
    }
  }

  return {
    async *streamText(req, signal): AsyncIterable<StreamEvent> {
      const usage = { inputTokens: 0, outputTokens: 0 };
      let stopReason: string | null = null;

      try {
        const stream = await client.messages.create(
          { ...base(req, STREAM_MAX_TOKENS), stream: true },
          { signal },
        );
        for await (const event of stream) {
          if (event.type === "message_start") {
            usage.inputTokens = event.message.usage.input_tokens;
          } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            yield { type: "text", delta: event.delta.text };
          } else if (event.type === "message_delta") {
            usage.outputTokens = event.usage.output_tokens;
            stopReason = event.delta.stop_reason;
          }
        }
        // SDK streams end quietly when aborted or disconnected instead of throwing.
        const cutShort = stopReason === null ? new LLMError("truncated") : unfinished(stopReason);
        const error = signal?.aborted ? new LLMError("aborted") : cutShort;
        yield error ? { type: "error", error, usage } : { type: "done", usage };
      } catch (error) {
        yield { type: "error", error: toLLMError(error, signal, classify), usage };
      }
    },

    generateObject<T>(req: ChatRequest, schema: z.ZodType<T>, signal?: AbortSignal) {
      return generateWithRetry(objectAttempt, req, schema, signal);
    },

    async testConnection(signal) {
      try {
        await client.models.list({ limit: 1 }, { signal });
      } catch (error) {
        throw toLLMError(error, signal, classify);
      }
    },

    async listModels(signal) {
      try {
        const models: ModelInfo[] = [];
        for await (const model of client.models.list({ limit: 100 }, { signal })) {
          models.push({
            id: model.id,
            label: model.display_name,
            ...(model.max_input_tokens && { contextWindow: model.max_input_tokens }),
          });
        }
        return models;
      } catch (error) {
        throw toLLMError(error, signal, classify);
      }
    },
  };
}
