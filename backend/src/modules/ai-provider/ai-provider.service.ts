import { createError } from '../../middlewares/error.middleware';
import { getAdapter, getProvider, PROVIDERS } from './ai-provider.registry';
import { AiChatParams, AiChatResult } from './adapters/types';
import { AiUsageMeta, recordAiUsage } from '../ai-usage/ai-usage.service';
import logger from '../../utils/logger';

function mapProviderError(err: any, fallback: string): never {
  const status = err?.response?.status;
  const providerMsg =
    err?.response?.data?.error?.message ||
    err?.response?.data?.message ||
    err?.response?.data?.error;

  if (status === 401 || status === 403) throw createError('API key tidak valid atau tidak memiliki akses', 400);
  if (status === 404) {
    throw createError(
      `Model atau endpoint tidak ditemukan untuk provider ini${providerMsg ? `: ${String(providerMsg).slice(0, 200)}` : ''}. Klik "Load Models" lalu pilih model dari daftar.`,
      400
    );
  }
  if (status === 429) throw createError('Rate limit provider tercapai, coba lagi nanti', 429);
  if (status && providerMsg) throw createError(`${fallback}: ${String(providerMsg).slice(0, 300)}`, 502);
  if (err?.code === 'ECONNABORTED') throw createError('Koneksi ke provider timeout', 504);
  throw createError(fallback, 502);
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Error sementara (rate limit, server provider sibuk, timeout) yang layak dicoba ulang. */
function isRetryable(err: any): boolean {
  const status = err?.response?.status;
  // Kuota/billing habis bukan rate limit sementara: percuma dicoba ulang.
  const code = err?.response?.data?.error?.code || err?.response?.data?.error?.type;
  if (code === 'insufficient_quota' || code === 'billing_not_active') return false;
  if (status === 429 || status === 408 || status === 409 || (status >= 500 && status <= 599)) return true;
  return !status && ['ECONNABORTED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNREFUSED'].includes(err?.code);
}

/** Lama tunggu sebelum percobaan ke-n: ikuti header retry-after bila ada, else backoff + jitter. */
function retryDelayMs(err: any, attempt: number): number {
  const h = err?.response?.headers ?? {};
  const ms = Number(h['retry-after-ms']);
  const sec = Number(h['retry-after']);
  const hinted = Number.isFinite(ms) && ms > 0 ? ms : Number.isFinite(sec) && sec > 0 ? sec * 1000 : 0;
  const backoff = 2000 * 2 ** (attempt - 1) + Math.random() * 1000;
  return Math.min(20_000, Math.max(hinted, backoff));
}

/**
 * Batas panggilan AI latar belakang yang berjalan bersamaan. Saat trafik ramai,
 * puluhan chat yang menembak provider sekaligus memicu rate limit sehingga
 * sebagian tidak terbalas; dengan antrean, semuanya tetap diproses bergiliran.
 * Balasan chat (AUTO_REPLY) didahulukan dari analisis CRM / follow-up.
 */
const MAX_BACKGROUND = Math.max(1, Number(process.env.AI_MAX_CONCURRENCY) || 6);
let running = 0;
const waitingHigh: Array<() => void> = [];
const waitingLow: Array<() => void> = [];

async function acquireSlot(highPriority: boolean): Promise<() => void> {
  if (running >= MAX_BACKGROUND) {
    await new Promise<void>(resolve => (highPriority ? waitingHigh : waitingLow).push(resolve));
  } else {
    running += 1;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = waitingHigh.shift() ?? waitingLow.shift();
    // Slot langsung dioper ke antrean berikutnya (running tidak berubah).
    if (next) next();
    else running -= 1;
  };
}

const BACKGROUND_SOURCES = new Set(['AUTO_REPLY', 'FOLLOW_UP', 'CRM_PIPELINE']);

export class AiProviderService {
  listProviders() {
    return PROVIDERS.map(p => ({
      id: p.id,
      name: p.name,
      description: p.description,
      keyPlaceholder: p.keyPlaceholder,
      models: p.defaultModels,
    }));
  }

  /** Ambil model aktual dari provider; fallback ke daftar default bila tanpa API key. */
  async listModels(provider: string, apiKey?: string) {
    const config = getProvider(provider);
    if (!config) throw createError('Provider tidak dikenal', 400);
    if (!apiKey?.trim()) return config.defaultModels;

    const adapter = getAdapter(provider)!;
    try {
      const models = await adapter.listModels(apiKey.trim());
      return models.length ? models : config.defaultModels;
    } catch (err) {
      mapProviderError(err, 'Gagal mengambil daftar model dari provider');
    }
  }

  /** Validasi API key dengan memanggil endpoint daftar model provider. */
  async testConnection(provider: string, apiKey: string) {
    if (!apiKey?.trim()) throw createError('API key wajib diisi', 400);
    const adapter = getAdapter(provider);
    if (!adapter) throw createError('Provider tidak dikenal', 400);
    try {
      const models = await adapter.listModels(apiKey.trim());
      return { ok: true, modelCount: models.length, models: models.slice(0, 10) };
    } catch (err) {
      mapProviderError(err, 'Gagal terhubung ke provider');
    }
  }

  /** `usageMeta` diisi supaya pemakaian token tercatat ke ai_usage_logs. */
  async chat(provider: string, apiKey: string, params: AiChatParams, usageMeta?: AiUsageMeta): Promise<AiChatResult> {
    const adapter = getAdapter(provider);
    if (!adapter) throw createError('Provider tidak dikenal', 400);
    if (!apiKey?.trim()) throw createError('API key belum dikonfigurasi untuk agent ini', 400);
    if (!params.model?.trim()) throw createError('Model belum dipilih', 400);
    const background = !!usageMeta && BACKGROUND_SOURCES.has(usageMeta.source);
    // Balasan otomatis lebih sabar (3x ulang); permintaan interaktif cukup 1x supaya UI tidak lama menunggu.
    const maxRetries = background ? 3 : 1;
    const release = background ? await acquireSlot(usageMeta!.source === 'AUTO_REPLY') : () => undefined;
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await adapter.chat(apiKey.trim(), params);
          if (usageMeta) recordAiUsage(usageMeta, provider, params.model, result.usage);
          return result;
        } catch (err: any) {
          if (attempt >= maxRetries || !isRetryable(err)) throw err;
          const wait = retryDelayMs(err, attempt + 1);
          logger.warn(
            `AI provider ${provider}/${params.model} gagal sementara (${err?.response?.status ?? err?.code}), coba ulang ${attempt + 1}/${maxRetries} dalam ${Math.round(wait / 1000)} dtk`
          );
          await sleep(wait);
        }
      }
    } catch (err) {
      mapProviderError(err, 'Gagal memproses permintaan ke provider');
    } finally {
      release();
    }
  }
}

export const aiProviderService = new AiProviderService();
