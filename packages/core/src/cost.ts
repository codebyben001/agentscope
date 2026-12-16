import { PRICE_TABLE_VERSION } from "./limits.js";

export interface ModelPrice {
  id: string;
  provider: "openai" | "anthropic";
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion?: number;
  longContext?: {
    thresholdTokens: number;
    inputPerMillion: number;
    outputPerMillion: number;
    cacheReadPerMillion?: number;
  };
}

/**
 * Standard (non-batch, non-flex) published list prices in USD per 1M tokens.
 * OpenAI figures are from the published model pricing table.
 * Anthropic figures are from the Claude platform pricing page.
 * Both were copied on 2026-12-16. This is an estimate, not an invoice.
 * Models absent from the table stay unpriced.
 */
export const MODEL_PRICES: readonly ModelPrice[] = [
  {
    id: "gpt-4o-mini",
    provider: "openai",
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
    cacheReadPerMillion: 0.075,
  },
  {
    id: "gpt-4o",
    provider: "openai",
    inputPerMillion: 2.5,
    outputPerMillion: 10,
    cacheReadPerMillion: 1.25,
  },
  {
    id: "gpt-4.1-nano",
    provider: "openai",
    inputPerMillion: 0.1,
    outputPerMillion: 0.4,
    cacheReadPerMillion: 0.025,
  },
  {
    id: "gpt-4.1-mini",
    provider: "openai",
    inputPerMillion: 0.4,
    outputPerMillion: 1.6,
    cacheReadPerMillion: 0.1,
  },
  {
    id: "gpt-4.1",
    provider: "openai",
    inputPerMillion: 2,
    outputPerMillion: 8,
    cacheReadPerMillion: 0.5,
  },
  {
    id: "gpt-5-nano",
    provider: "openai",
    inputPerMillion: 0.05,
    outputPerMillion: 0.4,
    cacheReadPerMillion: 0.005,
  },
  {
    id: "gpt-5-mini",
    provider: "openai",
    inputPerMillion: 0.25,
    outputPerMillion: 2,
    cacheReadPerMillion: 0.025,
  },
  {
    id: "gpt-5",
    provider: "openai",
    inputPerMillion: 1.25,
    outputPerMillion: 10,
    cacheReadPerMillion: 0.125,
  },
  {
    id: "o4-mini",
    provider: "openai",
    inputPerMillion: 1.1,
    outputPerMillion: 4.4,
    cacheReadPerMillion: 0.275,
  },
  {
    id: "o3-mini",
    provider: "openai",
    inputPerMillion: 1.1,
    outputPerMillion: 4.4,
    cacheReadPerMillion: 0.55,
  },
  {
    id: "o3",
    provider: "openai",
    inputPerMillion: 2,
    outputPerMillion: 8,
    cacheReadPerMillion: 0.5,
  },
  {
    id: "o1-mini",
    provider: "openai",
    inputPerMillion: 1.1,
    outputPerMillion: 4.4,
    cacheReadPerMillion: 0.55,
  },
  {
    id: "o1",
    provider: "openai",
    inputPerMillion: 15,
    outputPerMillion: 60,
    cacheReadPerMillion: 7.5,
  },
  { id: "text-embedding-3-small", provider: "openai", inputPerMillion: 0.02, outputPerMillion: 0 },
  { id: "text-embedding-3-large", provider: "openai", inputPerMillion: 0.13, outputPerMillion: 0 },
  {
    id: "claude-haiku-4-5",
    provider: "anthropic",
    inputPerMillion: 1,
    outputPerMillion: 5,
    cacheReadPerMillion: 0.1,
  },
  {
    id: "claude-sonnet-4-6",
    provider: "anthropic",
    inputPerMillion: 3,
    outputPerMillion: 15,
    cacheReadPerMillion: 0.3,
  },
  {
    id: "claude-sonnet-4-5",
    provider: "anthropic",
    inputPerMillion: 3,
    outputPerMillion: 15,
    cacheReadPerMillion: 0.3,
  },
  {
    id: "claude-sonnet-4",
    provider: "anthropic",
    inputPerMillion: 3,
    outputPerMillion: 15,
    cacheReadPerMillion: 0.3,
  },
  {
    id: "claude-opus-4-5",
    provider: "anthropic",
    inputPerMillion: 5,
    outputPerMillion: 25,
    cacheReadPerMillion: 0.5,
  },
  {
    id: "claude-opus-4-1",
    provider: "anthropic",
    inputPerMillion: 15,
    outputPerMillion: 75,
    cacheReadPerMillion: 1.5,
  },
  {
    id: "claude-opus-4",
    provider: "anthropic",
    inputPerMillion: 15,
    outputPerMillion: 75,
    cacheReadPerMillion: 1.5,
  },
  {
    id: "claude-sonnet-5-5",
    provider: "anthropic",
    inputPerMillion: 2,
    outputPerMillion: 10,
    cacheReadPerMillion: 0.1,
  },
  {
    id: "claude-opus-5-5",
    provider: "anthropic",
    inputPerMillion: 4,
    outputPerMillion: 20,
    cacheReadPerMillion: 0.2,
  },
  {
    id: "claude-haiku-5-5",
    provider: "anthropic",
    inputPerMillion: 0.1,
    outputPerMillion: 0.5,
    cacheReadPerMillion: 0.01,
    longContext: {
      thresholdTokens: 100_000,
      inputPerMillion: 0.5,
      outputPerMillion: 2.5,
      cacheReadPerMillion: 0.05,
    },
  },
  {
    id: "claude-3-5-haiku",
    provider: "anthropic",
    inputPerMillion: 0.8,
    outputPerMillion: 4,
    cacheReadPerMillion: 0.08,
  },
  {
    id: "claude-3-5-sonnet",
    provider: "anthropic",
    inputPerMillion: 3,
    outputPerMillion: 15,
    cacheReadPerMillion: 0.3,
  },
  {
    id: "claude-3-opus",
    provider: "anthropic",
    inputPerMillion: 15,
    outputPerMillion: 75,
    cacheReadPerMillion: 1.5,
  },
];

export interface CostEstimate {
  microUsd: number;
  priceVersion: string;
  priced: true;
  modelId: string;
}

export interface UnpricedEstimate {
  microUsd: null;
  priceVersion: string;
  priced: false;
  modelId: null;
}

export function lookupModelPrice(model: string | null | undefined): ModelPrice | null {
  if (!model) return null;
  const normalized = model.trim().toLowerCase();
  if (!normalized) return null;
  const exact = MODEL_PRICES.find((entry) => entry.id === normalized);
  if (exact) return exact;
  let best: ModelPrice | null = null;
  for (const entry of MODEL_PRICES) {
    if (normalized.startsWith(`${entry.id}-`) || normalized.startsWith(`${entry.id}@`)) {
      if (!best || entry.id.length > best.id.length) best = entry;
    }
  }
  return best;
}

export function estimateCost(input: {
  model: string | null | undefined;
  inputTokens: number | null | undefined;
  outputTokens: number | null | undefined;
  cacheReadTokens?: number | null;
}): CostEstimate | UnpricedEstimate {
  const price = lookupModelPrice(input.model);
  const inputTokens = nonNegative(input.inputTokens);
  const outputTokens = nonNegative(input.outputTokens);
  const cacheReadTokens = Math.min(nonNegative(input.cacheReadTokens), inputTokens);
  if (!price) {
    return { microUsd: null, priceVersion: PRICE_TABLE_VERSION, priced: false, modelId: null };
  }
  const long =
    price.longContext && inputTokens > price.longContext.thresholdTokens ? price.longContext : null;
  const inputRate = long?.inputPerMillion ?? price.inputPerMillion;
  const outputRate = long?.outputPerMillion ?? price.outputPerMillion;
  const cacheRate = long?.cacheReadPerMillion ?? price.cacheReadPerMillion;
  const freshInput = cacheRate === undefined ? inputTokens : inputTokens - cacheReadTokens;
  const micro =
    freshInput * inputRate +
    (cacheRate === undefined ? 0 : cacheReadTokens * cacheRate) +
    outputTokens * outputRate;
  if (!Number.isFinite(micro)) {
    return { microUsd: null, priceVersion: PRICE_TABLE_VERSION, priced: false, modelId: null };
  }
  return {
    microUsd: Math.round(micro),
    priceVersion: PRICE_TABLE_VERSION,
    priced: true,
    modelId: price.id,
  };
}

function nonNegative(value: number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}
