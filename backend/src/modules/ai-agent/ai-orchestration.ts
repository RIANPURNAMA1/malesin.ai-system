import { randomUUID } from 'crypto';
import type { AiAgent } from '@prisma/client';
import prisma from '../../config/database';
import logger from '../../utils/logger';
import { createError } from '../../middlewares/error.middleware';
import { getIO } from '../../sockets/socket.server';
import { matchKeyword } from './ai-routing.config';

/**
 * Orkestrasi multi-agent: satu kanal punya agent utama, lalu percakapan bisa
 * diserahkan ke agent spesialis berdasarkan kata kunci, tahap pipeline, atau
 * label. Agent yang sedang menangani disimpan per percakapan di
 * `conversation.metadata.aiOrchestration`. Riwayat chat tidak terikat agent,
 * jadi konteks otomatis ikut terbawa saat serah terima.
 */

export type OrchestrationTrigger = 'keyword' | 'stage' | 'label';

export interface OrchestrationRule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: OrchestrationTrigger;
  keywords: string[];
  stageIds: string[];
  labelIds: string[];
  targetAgentId: string | null;
  /** Pesan transisi ke pelanggan saat diserahkan (kosong = tanpa pesan). */
  transitionMessage: string;
}

export interface OrchestrationConfig {
  enabled: boolean;
  rules: OrchestrationRule[];
  /** Batas serah terima per percakapan, mencegah agent saling lempar. */
  maxHandoffs: number;
}

export interface HandoffRecord {
  from: string;
  fromName: string;
  to: string;
  toName: string;
  reason: string;
  at: string;
  /** manual = diubah admin dari inbox. */
  by?: 'rule' | 'manual';
}

export interface OrchestrationState {
  activeAgentId: string;
  activeAgentName: string;
  since: string;
  handoffs: HandoffRecord[];
}

export const MAX_ORCHESTRATION_RULES = 20;
const MAX_LIST = 30;
const MAX_TEXT = 1000;
/** Jangan kembali ke agent sebelumnya dalam jendela ini (anti ping-pong). */
const BOUNCE_WINDOW_MS = 10 * 60_000;

const TRIGGERS: OrchestrationTrigger[] = ['keyword', 'stage', 'label'];

export const DEFAULT_ORCHESTRATION_CONFIG: OrchestrationConfig = { enabled: false, rules: [], maxHandoffs: 3 };

const str = (v: unknown, max = MAX_TEXT) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strList = (v: unknown) =>
  Array.isArray(v) ? [...new Set(v.map(x => str(x, 100)).filter(Boolean))].slice(0, MAX_LIST) : [];

export function normalizeOrchestrationConfig(raw: unknown): OrchestrationConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rules = (Array.isArray(r.rules) ? r.rules : []).slice(0, MAX_ORCHESTRATION_RULES).map((item): OrchestrationRule => {
    const x = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    return {
      id: str(x.id, 64) || randomUUID(),
      name: str(x.name, 100),
      enabled: x.enabled !== false,
      trigger: TRIGGERS.includes(x.trigger as OrchestrationTrigger) ? (x.trigger as OrchestrationTrigger) : 'keyword',
      keywords: strList(x.keywords),
      stageIds: strList(x.stageIds),
      labelIds: strList(x.labelIds),
      targetAgentId: str(x.targetAgentId, 64) || null,
      transitionMessage: str(x.transitionMessage),
    };
  });
  const max = Number(r.maxHandoffs);
  return {
    enabled: r.enabled === true,
    rules,
    maxHandoffs: Number.isFinite(max) ? Math.min(10, Math.max(1, Math.round(max))) : DEFAULT_ORCHESTRATION_CONFIG.maxHandoffs,
  };
}

export function readOrchestrationState(metadata: unknown): OrchestrationState | null {
  const s = (metadata as any)?.aiOrchestration;
  return s && typeof s.activeAgentId === 'string' ? (s as OrchestrationState) : null;
}

async function writeState(conversationId: string, companyId: string, state: OrchestrationState | null) {
  const conv = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { metadata: true } });
  if (!conv) return;
  const metadata = { ...((conv.metadata as Record<string, unknown> | null) ?? {}), aiOrchestration: state };
  await prisma.conversation.update({ where: { id: conversationId }, data: { metadata: metadata as any } });
  getIO().to(`company:${companyId}`).emit('conversation:ai-agent', { conversationId, aiOrchestration: state });
}

export interface HandoffResult {
  from: AiAgent;
  rule: OrchestrationRule;
  reason: string;
}

/**
 * Tentukan agent yang menangani pesan ini. Mulai dari agent aktif percakapan
 * (atau agent utama kanal), lalu cek aturan orkestrasi agent tersebut.
 */
export async function resolveConversationAgent(params: {
  companyId: string;
  conversationId: string;
  contactId: string | null;
  primary: AiAgent;
  text: string;
  metadata: unknown;
}): Promise<{ agent: AiAgent; handoff: HandoffResult | null }> {
  const { companyId, conversationId, primary, text } = params;
  const state = readOrchestrationState(params.metadata);

  let current = primary;
  if (state && state.activeAgentId !== primary.id) {
    const active = await prisma.aiAgent.findFirst({ where: { id: state.activeAgentId, companyId, isActive: true } });
    if (active) current = active;
  }

  const config = normalizeOrchestrationConfig(current.orchestrationConfig);
  const rules = config.rules.filter(r => r.enabled && r.targetAgentId && r.targetAgentId !== current.id);
  if (!config.enabled || !rules.length) return { agent: current, handoff: null };

  const handoffs = state?.handoffs ?? [];
  if (handoffs.length >= config.maxHandoffs) return { agent: current, handoff: null };
  const last = handoffs[handoffs.length - 1];

  // Data pendukung dimuat sekali dan hanya bila ada aturan yang membutuhkannya.
  let labelIds: Set<string> | null = null;
  let stageId: string | null | undefined;
  const loadLabels = async () => {
    if (!labelIds) {
      const rows = await prisma.conversationLabel.findMany({ where: { conversationId }, select: { labelId: true } });
      labelIds = new Set(rows.map(r => r.labelId));
    }
    return labelIds;
  };
  const loadStage = async () => {
    if (stageId === undefined) {
      const deal = params.contactId
        ? await prisma.deal.findFirst({
            where: { companyId, contactId: params.contactId, status: 'OPEN' },
            orderBy: { lastActivityAt: 'desc' },
            select: { stageId: true },
          })
        : null;
      stageId = deal?.stageId ?? null;
    }
    return stageId;
  };

  for (const rule of rules) {
    if (last && last.from === rule.targetAgentId && Date.now() - new Date(last.at).getTime() < BOUNCE_WINDOW_MS) continue;

    let reason: string | null = null;
    if (rule.trigger === 'keyword') {
      const kw = matchKeyword(text, rule.keywords);
      if (kw) reason = `kata kunci "${kw}"`;
    } else if (rule.trigger === 'stage') {
      const stage = rule.stageIds.length ? await loadStage() : null;
      if (stage && rule.stageIds.includes(stage)) reason = 'tahap pipeline';
    } else if (rule.trigger === 'label') {
      const labels = rule.labelIds.length ? await loadLabels() : null;
      if (labels && rule.labelIds.some(id => labels.has(id))) reason = 'label percakapan';
    }
    if (!reason) continue;

    const target = await prisma.aiAgent.findFirst({ where: { id: rule.targetAgentId!, companyId, isActive: true } });
    if (!target) continue;

    const now = new Date().toISOString();
    const record: HandoffRecord = {
      from: current.id, fromName: current.name, to: target.id, toName: target.name,
      reason: rule.name ? `${rule.name} (${reason})` : reason, at: now, by: 'rule',
    };
    await writeState(conversationId, companyId, {
      activeAgentId: target.id,
      activeAgentName: target.name,
      since: now,
      handoffs: [...handoffs, record].slice(-20),
    });
    logger.info('Orkestrasi AI: percakapan diserahkan ke agent lain', { conversationId, from: current.id, to: target.id, reason: record.reason });
    return { agent: target, handoff: { from: current, rule, reason: record.reason } };
  }

  return { agent: current, handoff: null };
}

/** Catatan untuk prompt agent baru supaya melanjutkan percakapan dengan mulus. */
export function handoffContext(handoff: HandoffResult): string {
  return [
    `Catatan serah terima: percakapan ini baru dialihkan dari agent "${handoff.from.name}" ke kamu (alasan: ${handoff.reason}).`,
    'Riwayat chat di atas tetap berlaku. Lanjutkan percakapan dengan mulus: jangan menyapa atau memperkenalkan diri ulang,',
    'jangan menanyakan ulang data yang sudah diberikan pelanggan, dan langsung bantu sesuai pesan terakhir pelanggan.',
  ].join(' ');
}

/** Ganti agent yang menangani percakapan secara manual dari inbox (null = kembali ke agent utama). */
export async function setConversationAgent(companyId: string, conversationId: string, agentId: string | null) {
  const conv = await prisma.conversation.findFirst({ where: { id: conversationId, companyId }, select: { metadata: true } });
  if (!conv) throw createError('Percakapan tidak ditemukan', 404);
  const state = readOrchestrationState(conv.metadata);
  if (!agentId) {
    await writeState(conversationId, companyId, null);
    return null;
  }
  const target = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { id: true, name: true } });
  if (!target) throw createError('AI Agent tidak ditemukan', 404);
  const now = new Date().toISOString();
  const next: OrchestrationState = {
    activeAgentId: target.id,
    activeAgentName: target.name,
    since: now,
    handoffs: [
      ...(state?.handoffs ?? []),
      {
        from: state?.activeAgentId ?? '', fromName: state?.activeAgentName ?? 'Agent utama',
        to: target.id, toName: target.name, reason: 'Diubah manual oleh admin', at: now, by: 'manual' as const,
      },
    ].slice(-20),
  };
  await writeState(conversationId, companyId, next);
  return next;
}

// ---------------------------------------------------------------------------
// Pengaturan per agent (tab Orkestrasi)
// ---------------------------------------------------------------------------

export async function getOrchestration(companyId: string, agentId: string) {
  const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { orchestrationConfig: true } });
  if (!agent) throw createError('AI Agent tidak ditemukan', 404);
  const agents = await prisma.aiAgent.findMany({
    where: { companyId, id: { not: agentId } },
    select: { id: true, name: true, isActive: true, description: true },
    orderBy: { createdAt: 'asc' },
  });
  return { config: normalizeOrchestrationConfig(agent.orchestrationConfig), agents };
}

export async function saveOrchestration(companyId: string, agentId: string, raw: unknown) {
  const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { id: true } });
  if (!agent) throw createError('AI Agent tidak ditemukan', 404);
  const config = normalizeOrchestrationConfig(raw);

  const targetIds = [...new Set(config.rules.map(r => r.targetAgentId).filter((id): id is string => !!id))];
  if (targetIds.includes(agentId)) throw createError('Agent tujuan tidak boleh agent ini sendiri', 400);
  const valid = await prisma.aiAgent.count({ where: { companyId, id: { in: targetIds } } });
  if (valid !== targetIds.length) throw createError('Ada agent tujuan yang tidak ditemukan', 400);
  for (const rule of config.rules) {
    if (!rule.enabled) continue;
    if (!rule.targetAgentId) throw createError(`Aturan "${rule.name || 'tanpa nama'}" belum memilih agent tujuan`, 400);
    const empty = rule.trigger === 'keyword' ? !rule.keywords.length : rule.trigger === 'stage' ? !rule.stageIds.length : !rule.labelIds.length;
    if (empty) throw createError(`Aturan "${rule.name || 'tanpa nama'}" belum punya kondisi`, 400);
  }

  await prisma.aiAgent.update({ where: { id: agentId }, data: { orchestrationConfig: config as any } });
  return config;
}
