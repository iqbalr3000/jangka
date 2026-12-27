import { type Database, instanceSettings, type llmProviders, type Transaction } from "@jangka/db";
import {
  LLMError,
  type ModelInfo,
  type ProviderConfig,
  type ProviderFactory,
  type ProviderKind,
} from "@jangka/llm";
import { CryptoError, decryptSecret } from "@jangka/shared/crypto";
import { AppError } from "@jangka/shared/errors";
import { type LLMProviderView, llmErrorReason } from "@jangka/shared/llm";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Logger } from "../logger";

type Db = Database | Transaction;
export type ProviderRow = typeof llmProviders.$inferSelect;

type DefaultModel = {
  providerId: string | null;
  model: string | null;
  contextWindow: number | null;
};

export async function defaultProvider(db: Db): Promise<DefaultModel> {
  const [row] = await db
    .select({
      providerId: instanceSettings.defaultLlmProviderId,
      model: instanceSettings.defaultModel,
      contextWindow: instanceSettings.defaultModelContext,
    })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, 1));
  return row ?? { providerId: null, model: null, contextWindow: null };
}

export async function setDefault(db: Db, next: DefaultModel): Promise<void> {
  await db
    .update(instanceSettings)
    .set({
      defaultLlmProviderId: next.providerId,
      defaultModel: next.model,
      defaultModelContext: next.contextWindow,
    })
    .where(eq(instanceSettings.id, 1));
}

export async function clearDefault(db: Db): Promise<void> {
  await setDefault(db, { providerId: null, model: null, contextWindow: null });
}

export function providerView(row: ProviderRow, defaultId: string | null): LLMProviderView {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    keyLast4: row.keyLast4,
    baseUrl: row.baseUrl,
    enabled: row.enabled,
    lastTestedAt: row.lastTestedAt?.toISOString() ?? null,
    lastTestError: parseReason(row.lastTestError),
    isDefault: row.id === defaultId,
  };
}

function parseReason(value: string | null): LLMProviderView["lastTestError"] {
  if (value === null) return null;

  const reason = llmErrorReason.safeParse(value);
  return reason.success ? reason.data : "provider_down";
}

export function storedConfig(row: ProviderRow, masterKey: Buffer): ProviderConfig {
  if (row.apiKeyEnc === null) return { kind: row.kind, apiKey: "", baseUrl: row.baseUrl };
  try {
    return {
      kind: row.kind,
      apiKey: decryptSecret(row.apiKeyEnc, masterKey),
      baseUrl: row.baseUrl,
    };
  } catch (error) {
    if (!(error instanceof CryptoError)) throw error;
    throw new AppError(
      "conflict",
      409,
      "The stored key can't be decrypted (was MASTER_KEY changed?). Replace the key.",
    );
  }
}

/** Kind/key/base-URL rules shared by create and update; key rules skip the fake provider. */
export function assertProviderInput(
  input: { kind: ProviderKind; apiKey?: string; baseUrl?: string | null },
  fakeEnabled: boolean,
): void {
  if (input.kind === "fake" && !fakeEnabled) {
    throw new AppError("validation_failed", 400, "The fake provider is disabled");
  }
  if (input.baseUrl && input.kind !== "openai") {
    throw new AppError("validation_failed", 400, "A custom base URL is only supported for OpenAI", [
      { path: ["baseUrl"], message: "Only for OpenAI-compatible providers" },
    ]);
  }
  if (input.kind !== "fake" && input.apiKey !== undefined && input.apiKey.trim() === "") {
    throw new AppError("validation_failed", 400, "Invalid request", [
      { path: ["apiKey"], message: "Required" },
    ]);
  }
}

export function llmFailure(error: LLMError): AppError {
  return new AppError("llm_error", 502, error.message, {
    reason: error.code,
    ...(error.retryAfterSeconds !== undefined && { retryAfterSeconds: error.retryAfterSeconds }),
  });
}

/**
 * Runs a provider call; an `LLMError` is logged with kind + reason only (never the key or the
 * provider's message) and becomes `502 llm_error`.
 */
export async function callProvider<T>(
  logger: Logger,
  kind: ProviderKind,
  call: () => Promise<T>,
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!(error instanceof LLMError)) throw error;
    logger.warn({ providerKind: kind, reason: error.code }, "llm provider call failed");
    throw llmFailure(error);
  }
}

/** Test = authenticated call + model list; what create, key changes and "Test again" run. */
export async function testProvider(
  factory: ProviderFactory,
  logger: Logger,
  config: ProviderConfig,
): Promise<{ models: ModelInfo[]; latencyMs: number }> {
  const provider = factory(config);
  const started = performance.now();
  return callProvider(logger, config.kind, async () => {
    await provider.testConnection();
    const models = await provider.listModels();
    return { models, latencyMs: Math.round(performance.now() - started) };
  });
}

export const MODEL_CHECK_TIMEOUT_MS = 60_000;

/**
 * One small structured call, the kind every document needs: a model can be listed and still
 * reject it.
 */
export async function checkModel(
  factory: ProviderFactory,
  logger: Logger,
  config: ProviderConfig,
  model: string,
): Promise<void> {
  await callProvider(logger, config.kind, () =>
    factory(config).generateObject(
      { model, messages: [{ role: "user", content: "Set ok to true." }] },
      z.object({ ok: z.boolean() }),
      AbortSignal.timeout(MODEL_CHECK_TIMEOUT_MS),
    ),
  );
}
