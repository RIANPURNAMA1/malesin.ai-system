import prisma from '../../config/database';
import logger from '../../utils/logger';
import { MessageService } from '../message/message.service';
import { changeStage, emitDeal } from '../crm/pipeline.service';
import { syncDealOwner } from '../crm/deal-owner';
import { setAiPaused } from './ai-takeover';
import { RoutingConfig, RoutingRule } from './ai-routing.config';

/**
 * Eksekusi aksi routing (efek samping). Keputusan "aturan mana yang cocok"
 * ada di ai-routing.config.ts supaya bisa diuji tanpa database.
 */

const messages = new MessageService();

async function assignTo(companyId: string, conversationId: string, userId: string | null) {
  if (!userId) return;
  const user = await prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true } });
  if (!user) return;
  const current = await prisma.assignment.findFirst({ where: { conversationId, unassignedAt: null }, select: { userId: true } });
  if (current?.userId === userId) return;
  await prisma.assignment.updateMany({ where: { conversationId, unassignedAt: null }, data: { unassignedAt: new Date() } });
  await prisma.assignment.create({ data: { conversationId, userId } });
  await syncDealOwner(conversationId).catch(err => logger.warn('Gagal mengisi pemilik deal', err));
}

async function addLabel(companyId: string, conversationId: string, labelId: string | null) {
  if (!labelId) return;
  const label = await prisma.label.findFirst({ where: { id: labelId, companyId }, select: { id: true } });
  if (!label) return;
  await prisma.conversationLabel.upsert({
    where: { conversationId_labelId: { conversationId, labelId } },
    create: { conversationId, labelId },
    update: {},
  });
}

/** Pindahkan deal kontak ke tahap tujuan; buat deal baru bila belum ada di pipeline itu. */
async function moveToStage(companyId: string, contactId: string, stageId: string | null, reason: string) {
  if (!stageId) return;
  const stage = await prisma.pipelineStage.findFirst({ where: { id: stageId, pipeline: { companyId } } });
  if (!stage) return;
  const deal = await prisma.deal.findFirst({
    where: { pipelineId: stage.pipelineId, contactId },
    orderBy: { createdAt: 'desc' },
  });
  if (deal) {
    await changeStage(deal, stage, 'AI', { message: reason });
    return;
  }
  const contact = await prisma.contact.findUnique({ where: { id: contactId }, select: { name: true } });
  const created = await prisma.deal.create({
    data: {
      companyId, pipelineId: stage.pipelineId, stageId: stage.id, contactId,
      title: contact?.name ?? 'Lead baru',
      status: stage.kind === 'WON' ? 'WON' : stage.kind === 'LOST' ? 'LOST' : 'OPEN',
      activities: { create: { type: 'CREATED', actor: 'AI', toStageId: stage.id, message: reason } },
    },
  });
  emitDeal(companyId, created.id, stage.pipelineId);
}

async function markEscalation(conversationId: string, info: Record<string, unknown>) {
  const conv = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { metadata: true } });
  if (!conv) return;
  const metadata = { ...((conv.metadata as Record<string, unknown> | null) ?? {}), aiEscalation: info };
  await prisma.conversation.update({ where: { id: conversationId }, data: { metadata: metadata as any } });
}

/** Jumlah pesan AI yang sudah terkirim di percakapan sudah mencapai batas. */
export async function aiReplyLimitReached(conversationId: string, max: number): Promise<boolean> {
  if (!max) return false;
  const count = await prisma.message.count({
    where: { conversationId, direction: 'OUTBOUND', metadata: { path: '$.source', equals: 'AI' } },
  });
  return count >= max;
}

/**
 * Serahkan percakapan ke admin: kirim pesan serah-terima, assign & label
 * (bila diatur), lalu jeda AI sampai admin mengaktifkannya lagi.
 */
export async function escalateConversation(params: {
  companyId: string;
  conversationId: string;
  agentId: string;
  config: RoutingConfig;
  reason: string;
  keyword?: string;
  /** Untuk Evaluasi AI: versi agent & pertanyaan pelanggan yang memicu eskalasi. */
  agentVersion?: number;
  question?: string;
}) {
  const { companyId, conversationId, agentId, config, reason } = params;
  const esc = config.escalation;
  try {
    if (esc.handoffMessage.trim()) {
      await messages.sendMessage(companyId, conversationId, null, { type: 'TEXT', content: esc.handoffMessage.trim() }, {
        source: 'AI',
        aiAgentId: agentId,
        aiMeta: { v: params.agentVersion, q: params.question?.slice(0, 300), esc: reason },
      });
    }
  } catch (err) {
    logger.error('Pesan serah-terima AI gagal dikirim', { conversationId, error: err instanceof Error ? err.message : String(err) });
  }
  await assignTo(companyId, conversationId, esc.assignUserId);
  await addLabel(companyId, conversationId, esc.labelId);
  await setAiPaused(conversationId, true);
  await markEscalation(conversationId, { at: new Date().toISOString(), reason, keyword: params.keyword ?? null, agentId });
  logger.info('AI eskalasi ke admin', { companyId, conversationId, agentId, reason, keyword: params.keyword });
}

/**
 * Jalankan aksi semua aturan yang cocok. Hasil: pesan pengganti balasan AI
 * (aturan pertama yang punya pesan) dan apakah AI harus berhenti.
 */
export async function applyRoutingRules(params: {
  companyId: string;
  conversationId: string;
  contactId: string;
  agentId: string;
  rules: RoutingRule[];
}): Promise<{ replyMessage: string | null; stopAi: boolean }> {
  const { companyId, conversationId, contactId, rules } = params;
  let replyMessage: string | null = null;
  let stopAi = false;
  for (const rule of rules) {
    try {
      await assignTo(companyId, conversationId, rule.assignUserId);
      await addLabel(companyId, conversationId, rule.labelId);
      await moveToStage(companyId, contactId, rule.stageId, `Aturan routing AI: ${rule.name}`);
    } catch (err) {
      logger.error('Aksi aturan routing gagal', { conversationId, rule: rule.name, error: err instanceof Error ? err.message : String(err) });
    }
    replyMessage ??= rule.replyMessage;
    stopAi ||= rule.stopAi;
  }
  // Jeda AI (stopAi) dilakukan pemanggil SETELAH pesan pengganti terkirim.
  logger.info('Aturan routing AI diterapkan', { conversationId, rules: rules.map(r => r.name), stopAi, withReply: Boolean(replyMessage) });
  return { replyMessage, stopAi };
}
