import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';

/**
 * Pengaturan "Hemat Token" per AI agent (kolom `ai_agents.tokenSaverConfig`).
 *
 * - OFF       : perilaku lama, tanpa penghematan (default agent lama).
 * - BALANCED  : aman untuk kualitas: cache provider, media relevan, riwayat & knowledge sedikit dipangkas.
 * - MAX       : paling hemat: riwayat & knowledge dipangkas lebih banyak.
 * - CUSTOM    : diatur manual per opsi.
 */
export type TokenSaverMode = 'OFF' | 'BALANCED' | 'MAX' | 'CUSTOM';

export interface TokenSaverConfig {
  mode: TokenSaverMode;
  /** Susun prompt: bagian tetap di depan supaya kena diskon cache provider. */
  cacheOptimize: boolean;
  /** Katalog media hanya dikirim bila kata kunci media cocok dengan pesan. */
  mediaOnlyRelevant: boolean;
  /** Jumlah pesan riwayat chat yang dikirim ke AI. */
  historyMessages: number;
  /** Jumlah maksimal entri knowledge hasil pencarian. */
  maxKnowledge: number;
  /** Batas contoh balasan admin (gaya). Tidak melebihi pengaturan di tab gaya. */
  maxStyleExamples: number;
  /** Model untuk tugas latar (analisis CRM, profil gaya). null = sama dengan model agent. */
  backgroundModel: string | null;
}

type PresetValues = Omit<TokenSaverConfig, 'mode' | 'backgroundModel'>;

export const TOKEN_SAVER_PRESETS: Record<Exclude<TokenSaverMode, 'CUSTOM'>, PresetValues> = {
  OFF: { cacheOptimize: false, mediaOnlyRelevant: false, historyMessages: 40, maxKnowledge: 8, maxStyleExamples: 10 },
  BALANCED: { cacheOptimize: true, mediaOnlyRelevant: true, historyMessages: 15, maxKnowledge: 6, maxStyleExamples: 3 },
  MAX: { cacheOptimize: true, mediaOnlyRelevant: true, historyMessages: 8, maxKnowledge: 4, maxStyleExamples: 1 },
};

const MODES: TokenSaverMode[] = ['OFF', 'BALANCED', 'MAX', 'CUSTOM'];

const clampInt = (v: unknown, def: number, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export function normalizeTokenSaverConfig(raw: unknown): TokenSaverConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<TokenSaverConfig>;
  const mode: TokenSaverMode = MODES.includes(r.mode as TokenSaverMode) ? (r.mode as TokenSaverMode) : 'OFF';
  const backgroundModel = typeof r.backgroundModel === 'string' && r.backgroundModel.trim() ? r.backgroundModel.trim().slice(0, 120) : null;
  if (mode !== 'CUSTOM') return { mode, ...TOKEN_SAVER_PRESETS[mode], backgroundModel };
  const def = TOKEN_SAVER_PRESETS.BALANCED;
  return {
    mode,
    cacheOptimize: r.cacheOptimize !== undefined ? r.cacheOptimize === true : def.cacheOptimize,
    mediaOnlyRelevant: r.mediaOnlyRelevant !== undefined ? r.mediaOnlyRelevant === true : def.mediaOnlyRelevant,
    historyMessages: clampInt(r.historyMessages, def.historyMessages, 4, 40),
    maxKnowledge: clampInt(r.maxKnowledge, def.maxKnowledge, 1, 8),
    maxStyleExamples: clampInt(r.maxStyleExamples, def.maxStyleExamples, 0, 10),
    backgroundModel,
  };
}

/** Model untuk tugas latar (CRM, profil gaya): model hemat bila diatur, selain itu model agent. */
export function backgroundModelOf(agent: { model: string; tokenSaverConfig?: unknown }): string {
  return normalizeTokenSaverConfig(agent.tokenSaverConfig).backgroundModel || agent.model;
}

export const aiTokenSaverService = {
  async get(companyId: string, agentId: string) {
    const agent = await prisma.aiAgent.findFirst({
      where: { id: agentId, companyId },
      select: { tokenSaverConfig: true, provider: true, model: true },
    });
    if (!agent) throw createError('Agent tidak ditemukan', 404);
    return { config: normalizeTokenSaverConfig(agent.tokenSaverConfig), stats: await usageStats(companyId, agentId) };
  },

  async save(companyId: string, agentId: string, raw: unknown) {
    const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { id: true } });
    if (!agent) throw createError('Agent tidak ditemukan', 404);
    const config = normalizeTokenSaverConfig(raw);
    await prisma.aiAgent.update({ where: { id: agentId }, data: { tokenSaverConfig: config as unknown as Prisma.InputJsonValue } });
    return { config, stats: await usageStats(companyId, agentId) };
  },
};

/** Rata-rata pemakaian nyata 7 hari terakhir untuk balasan chat agent ini. */
async function usageStats(companyId: string, agentId: string) {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const agg = await prisma.aiUsageLog.aggregate({
    where: { companyId, agentId, source: 'AUTO_REPLY', createdAt: { gte: since } },
    _sum: { inputTokens: true, outputTokens: true, cachedTokens: true, costUsd: true },
    _count: { _all: true },
  });
  const calls = agg._count._all;
  const per = (v: number | null | undefined) => (calls ? Math.round(Number(v ?? 0) / calls) : 0);
  return {
    calls,
    avgInputTokens: per(agg._sum.inputTokens),
    avgOutputTokens: per(agg._sum.outputTokens),
    avgCachedTokens: per(agg._sum.cachedTokens),
    costUsd: Number(agg._sum.costUsd ?? 0),
  };
}
