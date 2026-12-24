import { AiProvider, Prisma } from '@prisma/client';
import prisma from '../../config/database';
import logger from '../../utils/logger';
import { AnalyticsQuery, range } from '../analytics/analytics.service';
import { estimateCost, priceFor } from './ai-usage.pricing';
import type { AiUsage } from '../ai-provider/adapters/types';

export type AiUsageSource = 'PLAYGROUND' | 'AUTO_REPLY' | 'FOLLOW_UP' | 'CRM_PIPELINE' | 'PAYMENT_PROOF' | 'COMMENT_REPLY' | 'STYLE_PROFILE' | 'OTHER';

export interface AiUsageMeta {
  companyId: string;
  agentId?: string | null;
  source: AiUsageSource;
}

const num = (v: unknown) => Number(v ?? 0);

/** Catat pemakaian token. Tidak pernah melempar error agar alur AI tidak terganggu. */
export function recordAiUsage(
  meta: AiUsageMeta,
  provider: string,
  model: string,
  usage?: AiUsage,
) {
  const inputTokens = Math.max(0, Math.round(usage?.inputTokens ?? 0));
  const outputTokens = Math.max(0, Math.round(usage?.outputTokens ?? 0));
  const cachedTokens = Math.min(inputTokens, Math.max(0, Math.round(Number(usage?.cachedTokens ?? 0)) || 0));
  const cacheWriteTokens = Math.max(0, Math.round(Number(usage?.cacheWriteTokens ?? 0)) || 0);
  if (!meta.companyId || (!inputTokens && !outputTokens)) return;
  const cost = estimateCost(provider, model, inputTokens, outputTokens, cachedTokens, cacheWriteTokens);
  prisma.aiUsageLog
    .create({
      data: {
        companyId: meta.companyId,
        agentId: meta.agentId || null,
        provider: provider as AiProvider,
        model,
        source: meta.source,
        inputTokens,
        outputTokens,
        cachedTokens,
        costUsd: cost,
      },
    })
    .catch(err => logger.error('Gagal mencatat pemakaian token AI', err));
}

export async function aiUsageSummary(companyId: string, q: AnalyticsQuery) {
  const { from, to, days } = range(q);
  const where = {
    companyId,
    createdAt: { gte: from, lte: to },
    ...(q.agentId ? { agentId: q.agentId } : {}),
  };
  const sum = { inputTokens: true, outputTokens: true, cachedTokens: true, costUsd: true } as const;

  const [total, byAgent, byModel, bySource, dailyRows, agents] = await Promise.all([
    prisma.aiUsageLog.aggregate({ where, _sum: sum, _count: { _all: true } }),
    prisma.aiUsageLog.groupBy({ by: ['agentId'], where, _sum: sum, _count: { _all: true } }),
    prisma.aiUsageLog.groupBy({ by: ['provider', 'model'], where, _sum: sum, _count: { _all: true } }),
    prisma.aiUsageLog.groupBy({ by: ['source'], where, _sum: sum, _count: { _all: true } }),
    // Pengelompokan per hari memakai WIB (UTC+7), sama dengan analytics lain.
    prisma.$queryRaw<{ d: string; inp: unknown; outp: unknown; cost: unknown; calls: unknown }[]>`
      SELECT DATE_FORMAT(DATE_ADD(createdAt, INTERVAL 7 HOUR), '%Y-%m-%d') AS d,
             SUM(inputTokens) AS inp, SUM(outputTokens) AS outp, SUM(costUsd) AS cost, COUNT(*) AS calls
      FROM ai_usage_logs
      WHERE companyId = ${companyId} AND createdAt >= ${from} AND createdAt <= ${to}
        ${q.agentId ? Prisma.sql`AND agentId = ${q.agentId}` : Prisma.empty}
      GROUP BY d`,
    prisma.aiAgent.findMany({ where: { companyId }, select: { id: true, name: true } }),
  ]);
  const agentName = new Map(agents.map(a => [a.id, a.name]));

  type Row = { _sum: { inputTokens: number | null; outputTokens: number | null; cachedTokens?: number | null; costUsd: unknown }; _count: { _all: number } };
  const stats = (r: Row) => {
    const inputTokens = num(r._sum.inputTokens);
    const outputTokens = num(r._sum.outputTokens);
    return { calls: r._count._all, inputTokens, outputTokens, cachedTokens: num(r._sum.cachedTokens), totalTokens: inputTokens + outputTokens, costUsd: num(r._sum.costUsd) };
  };
  const byCost = <T extends { costUsd: number; totalTokens: number }>(a: T, b: T) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens;

  const daily = new Map(days.map(d => [d, { date: d, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }]));
  for (const r of dailyRows) {
    const d = daily.get(r.d);
    if (!d) continue;
    d.calls = num(r.calls);
    d.inputTokens = num(r.inp);
    d.outputTokens = num(r.outp);
    d.costUsd = num(r.cost);
  }

  return {
    totals: stats(total as Row),
    daily: [...daily.values()],
    perAgent: byAgent
      .map(r => ({
        id: r.agentId ?? 'none',
        name: r.agentId ? agentName.get(r.agentId) ?? 'Agent terhapus' : 'Tanpa agent (uji coba)',
        ...stats(r as Row),
      }))
      .sort(byCost),
    perModel: byModel
      .map(r => ({ provider: r.provider, model: r.model, priced: !!priceFor(r.provider, r.model), ...stats(r as Row) }))
      .sort(byCost),
    perSource: bySource.map(r => ({ source: r.source, ...stats(r as Row) })).sort(byCost),
  };
}
