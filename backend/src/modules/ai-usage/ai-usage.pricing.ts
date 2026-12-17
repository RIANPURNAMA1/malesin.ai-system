import { AiProviderId } from '../ai-provider/adapters/types';

/**
 * Harga publik per 1 juta token (USD): [input, output]. Ini estimasi dari harga
 * standar tiap provider (tanpa diskon cache/batch) — perbarui bila harga berubah.
 * Pencocokan memakai prefix terpanjang, jadi varian bertanggal (mis.
 * `gpt-4o-2024-08-06`) ikut harga model dasarnya.
 */
const PRICES: Record<AiProviderId, Record<string, [number, number]>> = {
  OPENAI: {
    'gpt-5': [1.25, 10],
    'gpt-5-mini': [0.25, 2],
    'gpt-5-nano': [0.05, 0.4],
    'gpt-4.1': [2, 8],
    'gpt-4.1-mini': [0.4, 1.6],
    'gpt-4.1-nano': [0.1, 0.4],
    'gpt-4o': [2.5, 10],
    'gpt-4o-mini': [0.15, 0.6],
    'gpt-4-turbo': [10, 30],
    'gpt-4': [30, 60],
    'gpt-3.5-turbo': [0.5, 1.5],
    'o1': [15, 60],
    'o1-mini': [1.1, 4.4],
    'o3': [2, 8],
    'o3-mini': [1.1, 4.4],
    'o4-mini': [1.1, 4.4],
  },
  ANTHROPIC: {
    'claude-fable-5-2': [8, 40],
    'claude-fable-5-1': [10, 50],
    'claude-fable-5': [10, 50],
    'claude-opus-5-5': [4, 20],
    'claude-opus-5': [5, 25],
    'claude-opus-4-8': [5, 25],
    'claude-opus-4-7': [5, 25],
    'claude-opus-4-6': [5, 25],
    'claude-opus-4-5': [5, 25],
    'claude-opus-4': [15, 75],
    'claude-sonnet-5': [2, 10],
    'claude-sonnet-4': [3, 15],
    'claude-haiku-5-5': [0.1, 0.5],
    'claude-haiku-4-5': [1, 5],
    'claude-3-7-sonnet': [3, 15],
    'claude-3-5-sonnet': [3, 15],
    'claude-3-5-haiku': [0.8, 4],
    'claude-3-opus': [15, 75],
    'claude-3-haiku': [0.25, 1.25],
  },
  GOOGLE: {
    'gemini-2.5-pro': [1.25, 10],
    'gemini-2.5-flash': [0.3, 2.5],
    'gemini-2.5-flash-lite': [0.1, 0.4],
    'gemini-2.0-flash': [0.1, 0.4],
    'gemini-2.0-flash-lite': [0.075, 0.3],
    'gemini-1.5-pro': [1.25, 5],
    'gemini-1.5-flash': [0.075, 0.3],
    'gemini-1.5-flash-8b': [0.0375, 0.15],
  },
  GROQ: {
    'llama-3.3-70b': [0.59, 0.79],
    'llama-3.1-8b': [0.05, 0.08],
    'openai/gpt-oss-120b': [0.15, 0.75],
    'openai/gpt-oss-20b': [0.075, 0.3],
  },
};

export function priceFor(provider: string, model: string): [number, number] | null {
  const table = PRICES[provider as AiProviderId];
  if (!table) return null;
  const name = model.toLowerCase().replace(/^models\//, '');
  let best: string | null = null;
  for (const key of Object.keys(table)) {
    if (name.startsWith(key) && (!best || key.length > best.length)) best = key;
  }
  return best ? table[best] : null;
}

/**
 * Pengali harga input untuk token yang dibaca dari cache (perkiraan harga publik):
 * OpenAI gpt-5 10%, gpt-4.1/o3/o4 25%, gpt-4o/o1 50%; Anthropic 10%; Gemini 25%; Groq 50%.
 */
export function cacheReadFactor(provider: string, model: string): number {
  const name = model.toLowerCase();
  if (provider === 'ANTHROPIC') return 0.1;
  if (provider === 'GOOGLE') return 0.25;
  if (provider === 'GROQ') return 0.5;
  if (provider === 'OPENAI') {
    if (name.startsWith('gpt-5')) return 0.1;
    if (/^(gpt-4\.1|o3|o4)/.test(name)) return 0.25;
    return 0.5;
  }
  return 1;
}

/** Penulisan cache Anthropic lebih mahal 25% dari input biasa. */
const CACHE_WRITE_FACTOR = 1.25;

/**
 * Estimasi biaya USD; null bila harga model tidak dikenal.
 * `cachedTokens` / `cacheWriteTokens` adalah bagian dari `inputTokens`.
 */
export function estimateCost(
  provider: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0,
  cacheWriteTokens = 0,
): number | null {
  const price = priceFor(provider, model);
  if (!price) return null;
  const cached = Math.min(cachedTokens, inputTokens);
  const written = Math.min(cacheWriteTokens, inputTokens - cached);
  const plain = inputTokens - cached - written;
  const input = plain * price[0] + cached * price[0] * cacheReadFactor(provider, model) + written * price[0] * CACHE_WRITE_FACTOR;
  return (input + outputTokens * price[1]) / 1_000_000;
}
