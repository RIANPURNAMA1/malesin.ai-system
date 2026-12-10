import { AiAgent } from '@prisma/client';
import prisma from '../../config/database';
import logger from '../../utils/logger';
import { MessageService } from '../message/message.service';
import { aiAgentService } from './ai-agent.service';
import { channelFlags } from './ai-auto-reply.service';
import { isAiPaused } from './ai-takeover';
import { loadConversationHistory } from './ai-conversation-context';
import { isWithinSchedule } from './ai-schedule.service';
import { FollowUpConfig, FollowUpStep, normalizeFollowUpConfig } from './ai-followup.config';

/**
 * Follow-up otomatis: kirim pesan susulan ketika pelanggan belum membalas pesan
 * terakhir kita. Jadwal dihitung dari pesan terakhir (bukan follow-up) dan
 * berhenti sendiri begitu pelanggan membalas, karena pesan terakhir lalu INBOUND.
 *
 * State per percakapan disimpan di `conversation.metadata.followUp`.
 */

const TICK_MS = 60_000;
/** Toleransi keterlambatan: percakapan lebih lama dari langkah terakhir + ini diabaikan. */
const GRACE_MS = 12 * 60 * 60 * 1000;
const MAX_CONVERSATIONS_PER_CHANNEL = 200;
const TIMEZONE = 'Asia/Jakarta';

interface FollowUpState {
  /** Waktu pesan terakhir kita yang jadi patokan jadwal. */
  anchorAt: string;
  /** Jumlah langkah yang sudah diproses untuk anchor ini. */
  sent: number;
  /** Waktu follow-up terakhir selesai dikirim. */
  lastFollowUpAt: string;
}

function readState(metadata: unknown): FollowUpState | null {
  const state = (metadata as Record<string, unknown> | null)?.followUp;
  if (!state || typeof state !== 'object') return null;
  const s = state as Partial<FollowUpState>;
  return s.anchorAt && s.lastFollowUpAt ? { anchorAt: s.anchorAt, sent: Number(s.sent) || 0, lastFollowUpAt: s.lastFollowUpAt } : null;
}

/** Simpan state tanpa menimpa metadata lain (aiState, aiPausedUntil, dst). */
async function writeState(conversationId: string, state: FollowUpState) {
  const conv = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { metadata: true } });
  if (!conv) return;
  const metadata = { ...((conv.metadata as Record<string, unknown> | null) ?? {}), followUp: state };
  await prisma.conversation.update({ where: { id: conversationId }, data: { metadata: metadata as any } });
}

function currentHour(): number {
  const hour = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: TIMEZONE }).format(new Date());
  return Number(hour) % 24;
}

export function insideSendWindow(config: FollowUpConfig, hour = currentHour()): boolean {
  const { sendStartHour: start, sendEndHour: end } = config;
  if (start === end) return true;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

function formatDuration(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440} hari`;
  if (minutes % 60 === 0) return `${minutes / 60} jam`;
  return `${minutes} menit`;
}

/** Placeholder {nama} pada template diganti nama kontak. */
export function fillTemplate(message: string, contactName?: string | null): string {
  const name = contactName?.trim() && !/^\+?\d[\d\s-]*$/.test(contactName.trim()) ? contactName.trim() : 'Kak';
  return message.replace(/\{\s*(nama|name)\s*\}/gi, name);
}

/**
 * Tentukan langkah follow-up yang jatuh tempo. Bila beberapa langkah sudah
 * lewat (mis. fitur baru diaktifkan), hanya langkah terbaru yang dikirim.
 */
export function dueStepIndex(steps: FollowUpStep[], elapsedMs: number, alreadySent: number): number {
  let due = -1;
  steps.forEach((step, i) => {
    if (i >= alreadySent && elapsedMs >= step.delayMinutes * 60_000) due = i;
  });
  return due;
}

class AiFollowUpEngine {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private messages = new MessageService();

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    logger.info('AI follow-up engine started');
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.sweep();
    } catch (err) {
      logger.error('AI follow-up sweep failed', { error: err instanceof Error ? err.message : String(err) });
    } finally {
      this.running = false;
    }
  }

  private async sweep() {
    // Urutan createdAt sama dengan auto-reply: agent default = agent aktif pertama.
    const agents = await prisma.aiAgent.findMany({ where: { isActive: true }, orderBy: { createdAt: 'asc' } });
    const byCompany = new Map<string, AiAgent[]>();
    for (const a of agents) byCompany.set(a.companyId, [...(byCompany.get(a.companyId) ?? []), a]);

    const enabled = agents.filter(a => normalizeFollowUpConfig(a.followUpConfig).enabled);
    if (!enabled.length) return;

    for (const companyId of new Set(enabled.map(a => a.companyId))) {
      const companyAgents = byCompany.get(companyId) ?? [];
      const channels = await prisma.channel.findMany({ where: { companyId }, select: { id: true, name: true, type: true, metadata: true } });
      for (const channel of channels) {
        const flags = channelFlags(channel.metadata);
        if (!flags.aiEnabled) continue;
        const agent = flags.aiAgentId ? companyAgents.find(a => a.id === flags.aiAgentId) : companyAgents[0];
        if (!agent) continue;
        const config = normalizeFollowUpConfig(agent.followUpConfig);
        if (!config.enabled || !config.steps.length) continue;
        if (!insideSendWindow(config)) continue;
        await this.sweepChannel(agent, config, channel, flags);
      }
    }
  }

  private async sweepChannel(
    agent: AiAgent,
    config: FollowUpConfig,
    channel: { id: string; name: string; type: string },
    flags: ReturnType<typeof channelFlags>
  ) {
    const now = Date.now();
    const first = config.steps[0].delayMinutes * 60_000;
    const last = config.steps[config.steps.length - 1].delayMinutes * 60_000;
    const conversations = await prisma.conversation.findMany({
      where: {
        channelId: channel.id,
        status: { not: 'CLOSED' },
        lastMessageAt: { lte: new Date(now - first), gte: new Date(now - last - GRACE_MS) },
      },
      select: { id: true, metadata: true, contact: { select: { name: true, metadata: true } } },
      orderBy: { lastMessageAt: 'asc' },
      take: MAX_CONVERSATIONS_PER_CHANNEL,
    });

    for (const conv of conversations) {
      try {
        await this.processConversation(agent, config, channel, flags, conv);
      } catch (err) {
        logger.error('AI follow-up failed', {
          conversationId: conv.id,
          agentId: agent.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  private async processConversation(
    agent: AiAgent,
    config: FollowUpConfig,
    channel: { id: string; name: string; type: string },
    flags: ReturnType<typeof channelFlags>,
    conv: { id: string; metadata: unknown; contact: { name: string; metadata: unknown } }
  ) {
    if ((conv.contact.metadata as { aiDisabled?: boolean } | null)?.aiDisabled === true) return;
    if (isAiPaused(conv.metadata)) return;

    const latest = await prisma.message.findFirst({
      where: { conversationId: conv.id },
      orderBy: { sentAt: 'desc' },
      select: { direction: true, sentAt: true, metadata: true },
    });
    // Pelanggan sudah membalas → tidak ada follow-up.
    if (!latest || latest.direction !== 'OUTBOUND') return;
    // Jangan follow-up kontak yang belum pernah menghubungi kita (mis. hanya menerima broadcast).
    const hasInbound = await prisma.message.findFirst({
      where: { conversationId: conv.id, direction: 'INBOUND' },
      select: { id: true },
    });
    if (!hasInbound) return;

    const previous = readState(conv.metadata);
    const isOwnFollowUp = previous && latest.sentAt.getTime() <= new Date(previous.lastFollowUpAt).getTime();
    let anchorAt: Date;
    let sent: number;
    if (isOwnFollowUp) {
      anchorAt = new Date(previous!.anchorAt);
      sent = previous!.sent;
    } else {
      if ((latest.metadata as { source?: string } | null)?.source === 'BROADCAST') return;
      anchorAt = latest.sentAt;
      sent = 0;
    }

    const index = dueStepIndex(config.steps, Date.now() - anchorAt.getTime(), sent);
    if (index < 0) return;
    // Di luar jadwal kerja agent: tunda, dicek lagi di putaran berikutnya.
    if (!isWithinSchedule(agent.scheduleConfig)) return;
    const step = config.steps[index];

    // Klaim dulu supaya langkah ini tidak terkirim dua kali walau pengiriman gagal.
    await writeState(conv.id, { anchorAt: anchorAt.toISOString(), sent: index + 1, lastFollowUpAt: new Date().toISOString() });

    const sentCount = step.mode === 'AI'
      ? await this.sendAiFollowUp(agent, channel, flags, conv.id, step)
      : await this.sendText(agent, conv.id, fillTemplate(step.message, conv.contact.name));

    // Pesan follow-up tersimpan setelah klaim; perbarui supaya dikenali sebagai follow-up sendiri.
    await writeState(conv.id, { anchorAt: anchorAt.toISOString(), sent: index + 1, lastFollowUpAt: new Date().toISOString() });

    logger.info('AI follow-up sent', {
      conversationId: conv.id,
      agentId: agent.id,
      step: index + 1,
      mode: step.mode,
      messages: sentCount,
    });
  }

  private async sendText(agent: AiAgent, conversationId: string, content: string): Promise<number> {
    if (!content.trim()) return 0;
    await this.messages.sendMessage(agent.companyId, conversationId, null, { type: 'TEXT', content }, { source: 'AI', aiAgentId: agent.id });
    return 1;
  }

  private async sendAiFollowUp(
    agent: AiAgent,
    channel: { name: string; type: string },
    flags: ReturnType<typeof channelFlags>,
    conversationId: string,
    step: FollowUpStep
  ): Promise<number> {
    const history = await loadConversationHistory(conversationId);
    const prompt =
      `[PESAN SISTEM — bukan dari pelanggan] Pelanggan belum membalas pesan terakhirmu selama ${formatDuration(step.delayMinutes)}. ` +
      'Tulis SATU pesan follow-up singkat, ramah, dan natural untuk mengajak pelanggan melanjutkan percakapan. ' +
      'Jangan mengulang isi pesan sebelumnya dan jangan menyebut bahwa ini pesan otomatis. ' +
      `Instruksi follow-up: ${step.message}`;

    const result = await aiAgentService.replyForAgent(agent.companyId, {
      id: agent.id,
      provider: agent.provider,
      model: agent.model,
      apiKey: agent.apiKey,
      systemPrompt: agent.systemPrompt,
      communicationStyle: agent.communicationStyle,
      conversationFlow: agent.conversationFlow,
      communicationRules: agent.communicationRules,
      additionalInstructions: agent.additionalInstructions,
      version: agent.version,
      temperature: agent.temperature,
      maxTokens: agent.maxTokens,
    }, {
      message: prompt,
      useKnowledge: flags.useKnowledge,
      useMedia: false,
      usageSource: 'FOLLOW_UP',
      pipeline: `${channel.name} ${channel.type}`,
      history,
    });

    let count = 0;
    for (const item of result.messages) {
      if (item.type === 'text') {
        count += await this.sendText(agent, conversationId, item.content.trim());
      } else {
        await this.messages.sendMessage(agent.companyId, conversationId, null, {
          type: 'IMAGE', mediaUrl: item.url, content: item.caption || undefined, fileName: item.title,
        }, { source: 'AI', aiAgentId: agent.id });
        count += 1;
      }
    }
    return count;
  }
}

export const aiFollowUpEngine = new AiFollowUpEngine();
