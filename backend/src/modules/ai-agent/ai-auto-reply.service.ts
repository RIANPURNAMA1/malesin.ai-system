import prisma from '../../config/database';
import logger from '../../utils/logger';
import { getIO } from '../../sockets/socket.server';
import { MessageService } from '../message/message.service';
import { aiAgentService, AiReplyResult } from './ai-agent.service';
import { extractImageUrls, splitImageUrls } from './ai-reply';
import { AiBehavior, aiBehaviorOf, isAiPaused, setAiPaused } from './ai-takeover';
import { reserveReplyTurn } from './ai-reply-queue';
import { normalizeRoutingConfig, decideRouting } from './ai-routing.config';
import { escalateConversation, applyRoutingRules, aiReplyLimitReached } from './ai-routing.service';
import { whatsAppUnofficialService } from '../channel/whatsapp-unofficial.service';
import { resolveConversationAgent, handoffContext } from './ai-orchestration';
import { isWithinSchedule } from './ai-schedule.service';
import { normalizeTokenSaverConfig } from './ai-token-saver.config';
import {
  buildConversationStateContext,
  extractCustomerData,
  findDuplicateReply,
  loadConversationHistory,
  loadRecentAssistantReplies,
  mergeAiState,
  mergeTopics,
  normalizeText,
  readAiState,
} from './ai-conversation-context';

export interface AutoReplyInput {
  companyId: string;
  channelId: string;
  conversationId: string;
  /** Teks pesan masuk dari pelanggan. */
  text?: string | null;
  /** JID asal pesan (dipakai untuk mendeteksi grup). */
  remoteJid?: string | null;
  /** Percobaan ulang tertunda setelah provider AI gagal (rate limit / sibuk). */
  retry?: number;
}

export interface AutoReplyOutcome {
  replied: boolean;
  reason?: string;
  welcomeSent?: boolean;
  imagesSent: number;
  imagesFailed: number;
  result?: AiReplyResult;
}

export function channelFlags(metadata: unknown) {
  const meta = (metadata && typeof metadata === 'object' ? metadata : {}) as Record<string, unknown>;
  return {
    aiAgentId: typeof meta.aiAgentId === 'string' && meta.aiAgentId.trim() ? meta.aiAgentId.trim() : null,
    // false = AI dinonaktifkan untuk kanal ini (pengaturan kanal).
    aiEnabled: meta.aiEnabled !== false,
    // Default aktif; channel bisa mematikan lewat metadata.
    useKnowledge: meta.aiUseKnowledge !== false,
    useMedia: meta.aiUseMedia !== false,
  };
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Mengatur ritme balasan supaya terasa manusiawi: jeda awal acak, lalu animasi
 * "sedang mengetik..." (WhatsApp Unofficial) yang lamanya sebanding panjang pesan.
 * Sebelum tiap pesan dikirim, status jeda dicek ulang: kalau manusia mengambil
 * alih di tengah jalan, AI berhenti.
 */
function createPacer(opts: {
  channelId: string;
  channelType: string;
  conversationId: string;
  target: string | null;
  lid?: string | null;
  behavior: AiBehavior;
  startedAt: number;
}) {
  const { behavior: b } = opts;
  const isWa = opts.channelType === 'WHATSAPP_UNOFFICIAL' && !!opts.target;
  let first = true;
  let typingTimer: NodeJS.Timeout | null = null;

  const presence = (state: 'composing' | 'paused') =>
    isWa
      ? whatsAppUnofficialService.sendPresence(opts.channelId, opts.target!, state, opts.lid).catch(() => undefined)
      : Promise.resolve();

  const stopTyping = () => {
    if (typingTimer) { clearInterval(typingTimer); typingTimer = null; }
  };

  const paused = async () => {
    const conv = await prisma.conversation.findUnique({ where: { id: opts.conversationId }, select: { metadata: true } });
    return isAiPaused(conv?.metadata);
  };

  return {
    /**
     * Mulai animasi "mengetik" sejak AI mulai menyusun jawaban (bukan setelah
     * jawaban jadi), diperbarui tiap 8 detik sampai done() / pesan terkirim.
     */
    begin() {
      if (!isWa || !b.typingIndicator || typingTimer) return;
      void presence('composing');
      const t0 = Date.now();
      typingTimer = setInterval(() => {
        // Pengaman: jangan mengetik selamanya kalau proses macet.
        if (Date.now() - t0 > 120_000) return stopTyping();
        void presence('composing');
      }, 8_000);
      typingTimer.unref?.();
    },
    /** Tunggu giliran kirim. false = berhenti karena manusia mengambil alih. */
    async beforeSend(text: string): Promise<boolean> {
      if (first) {
        first = false;
        const delayMs = (b.replyDelayMin + Math.random() * (b.replyDelayMax - b.replyDelayMin)) * 1000;
        await sleep(Math.max(0, delayMs - (Date.now() - opts.startedAt)));
      }
      if (await paused()) { stopTyping(); await presence('paused'); return false; }

      if (isWa && b.typingIndicator) {
        // Status "mengetik" di WA kedaluwarsa ±10 detik, jadi dikirim ulang tiap 8 detik.
        // Minimal 2,5 detik supaya animasi sempat terlihat pelanggan.
        stopTyping();
        let remaining = Math.min(15_000, Math.max(2_500, (text.length / b.typingSpeed) * 1000));
        while (remaining > 0) {
          await presence('composing');
          const step = Math.min(remaining, 8_000);
          await sleep(step);
          remaining -= step;
        }
        if (await paused()) { await presence('paused'); return false; }
      }
      return true;
    },
    done: () => { stopTyping(); return presence('paused'); },
  };
}

/**
 * Pesan eskalasi deterministik: dikirim kalau AI tetap mengulang jawaban yang
 * sama setelah satu kali percobaan ulang.
 */
const ESCALATION_REPLY =
  'Mohon maaf kak 🙏 Sepertinya saya perlu bantuan admin untuk menjawab ini dengan tepat. ' +
  'Saya sambungkan ke admin kami ya, mohon ditunggu sebentar. Terima kasih 🙏';

/**
 * Antrean per percakapan. Dua pesan WhatsApp yang masuk hampir bersamaan tidak
 * boleh diproses paralel: proses kedua bisa membaca konteks sebelum balasan
 * pertama tersimpan, lalu mengulang jawaban yang sama.
 */
const conversationQueues = new Map<string, Promise<AutoReplyOutcome>>();
const latestInputs = new Map<string, { seq: number; input: AutoReplyInput }>();
let inputSeq = 0;
/** Percakapan yang sudah melewati antrean kanal tapi digantikan pesan lebih baru: gilirannya diteruskan. */
const passedTurns = new Set<string>();

/** Jendela penggabungan pesan beruntun (pelanggan sering mengirim 2–3 pesan). */
const BURST_WINDOW_MS = 1_200;

/** Setelah percobaan ulang di provider habis, chat dicoba lagi belakangan (jendela rate limit ±1 menit). */
const LATE_RETRIES = 2;
const LATE_RETRY_MS = 45_000;

/** Beri tahu admin supaya chat yang gagal dibalas AI tidak hilang diam-diam. */
function notifyReplyFailed(input: AutoReplyInput, error: string) {
  try {
    getIO().to(`company:${input.companyId}`).emit('notification', {
      type: 'AI_REPLY_FAILED',
      title: 'AI gagal membalas',
      body: `${(input.text ?? '').slice(0, 80)} — ${error.slice(0, 120)}. Mohon dibalas manual.`,
      conversationId: input.conversationId,
    });
  } catch (err) {
    logger.warn('Gagal mengirim notifikasi AI gagal membalas', err);
  }
}

/** Beri tahu dashboard bahwa AI sedang menyusun/mengirim balasan (indikator di daftar chat). */
function emitAiReplying(input: AutoReplyInput, active: boolean) {
  try {
    getIO().to(`company:${input.companyId}`).emit('conversation:ai-replying', { conversationId: input.conversationId, active });
  } catch { /* socket belum siap: indikator saja, abaikan */ }
}

const skipped = (reason: string): AutoReplyOutcome => ({
  replied: false,
  reason,
  imagesSent: 0,
  imagesFailed: 0,
});

/**
 * Auto-reply AI Agent untuk pesan masuk.
 *
 * Aturan penting:
 * - Hanya pesan masuk (bukan pesan kita sendiri) dan bukan grup.
 * - Agent dipilih dari `channel.metadata.aiAgentId`; kalau tidak diset, pakai
 *   agent aktif pertama milik company (backward compatible).
 * - Pesan teks dikirim lebih dulu, lalu gambar satu per satu. Kegagalan gambar
 *   tidak membatalkan pesan teks dan tidak melempar error ke webhook.
 */
class AiAutoReplyService {
  async maybeAutoReply(input: AutoReplyInput): Promise<AutoReplyOutcome> {
    const { conversationId } = input;
    const mySeq = ++inputSeq;
    latestInputs.set(conversationId, { seq: mySeq, input });

    const run = async (): Promise<AutoReplyOutcome> => {
      // Beri jeda singkat supaya pesan yang dikirim beruntun bisa digabung.
      // Pesan terbaru tetap memuat seluruh riwayat, jadi cukup satu balasan.
      await sleep(BURST_WINDOW_MS);
      const latest = latestInputs.get(conversationId);
      if (latest && latest.seq > mySeq) return skipped('superseded');
      const current = latest?.input ?? input;
      try {
        return await this.handle(current, latest?.seq ?? mySeq);
      } finally {
        emitAiReplying(current, false);
      }
    };

    const previous = conversationQueues.get(conversationId) ?? Promise.resolve(skipped('idle'));
    const next = previous.catch(() => skipped('failed')).then(run);
    conversationQueues.set(conversationId, next);
    try {
      return await next;
    } finally {
      if (conversationQueues.get(conversationId) === next) {
        conversationQueues.delete(conversationId);
        latestInputs.delete(conversationId);
        passedTurns.delete(conversationId);
      }
    }
  }

  private async handle(input: AutoReplyInput, seq: number): Promise<AutoReplyOutcome> {
    let startedAt = Date.now();
    const text = input.text?.trim();
    if (!text) return { replied: false, reason: 'no-text', imagesSent: 0, imagesFailed: 0 };
    if (input.remoteJid && /@(g\.us|broadcast)$/i.test(input.remoteJid)) {
      return { replied: false, reason: 'group-or-broadcast', imagesSent: 0, imagesFailed: 0 };
    }
    // Percobaan ulang tertunda: hanya kalau chat terakhir masih dari pelanggan
    // (belum dibalas admin / AI dari proses lain).
    if (input.retry) {
      const last = await prisma.message.findFirst({
        where: { conversationId: input.conversationId },
        orderBy: { sentAt: 'desc' },
        select: { direction: true },
      });
      if (last?.direction !== 'INBOUND') return skipped('already-answered');
    }

    const channel = await prisma.channel.findFirst({
      where: { id: input.channelId, companyId: input.companyId },
      select: { id: true, name: true, type: true, metadata: true },
    });
    if (!channel) return { replied: false, reason: 'channel-not-found', imagesSent: 0, imagesFailed: 0 };

    const flags = channelFlags(channel.metadata);
    if (!flags.aiEnabled) return { replied: false, reason: 'ai-disabled', imagesSent: 0, imagesFailed: 0 };
    const primaryAgent = flags.aiAgentId
      ? await prisma.aiAgent.findFirst({
          where: { id: flags.aiAgentId, companyId: input.companyId, isActive: true },
        })
      : await prisma.aiAgent.findFirst({
          where: { companyId: input.companyId, isActive: true },
          orderBy: { createdAt: 'asc' },
        });

    if (!primaryAgent) return { replied: false, reason: 'no-active-agent', imagesSent: 0, imagesFailed: 0 };
    // Di luar jadwal kerja agent: AI diam, chat ditangani admin manusia.
    if (!isWithinSchedule(primaryAgent.scheduleConfig)) return skipped('outside-schedule');

    // Human takeover: percakapan sedang ditangani manusia → AI diam.
    const conversation = await prisma.conversation.findUnique({
      where: { id: input.conversationId },
      select: { metadata: true, contactId: true, contact: { select: { phone: true, metadata: true } } },
    });
    // Nomor yang dikecualikan dari AI (pengaturan per kontak, berlaku di semua kanal).
    if ((conversation?.contact.metadata as { aiDisabled?: boolean } | null)?.aiDisabled === true) {
      return { replied: false, reason: 'contact-excluded', imagesSent: 0, imagesFailed: 0 };
    }
    if (isAiPaused(conversation?.metadata)) {
      return { replied: false, reason: 'human-takeover', imagesSent: 0, imagesFailed: 0 };
    }

    // --- Antrean kanal: chat yang masuk bersamaan dibalas bergiliran ---
    const behavior = aiBehaviorOf(channel.metadata);
    const waitMs = passedTurns.delete(input.conversationId) ? 0 : reserveReplyTurn(channel.id, behavior.queueGap);
    if (waitMs > 0) {
      logger.info('AI auto-reply menunggu giliran', { conversationId: input.conversationId, waitMs: Math.round(waitMs) });
      await sleep(waitMs);
      // Pelanggan menambah pesan selama menunggu: jawab yang terbaru saja, tanpa antre ulang.
      if ((latestInputs.get(input.conversationId)?.seq ?? seq) > seq) {
        passedTurns.add(input.conversationId);
        return skipped('superseded');
      }
      // Selama menunggu, admin bisa saja sudah mengambil alih chat ini.
      const fresh = await prisma.conversation.findUnique({ where: { id: input.conversationId }, select: { metadata: true } });
      if (isAiPaused(fresh?.metadata)) return skipped('human-takeover');
      startedAt = Date.now();
    }

    // --- Orkestrasi: agent aktif percakapan / serah terima ke agent spesialis ---
    const { agent, handoff } = await resolveConversationAgent({
      companyId: input.companyId,
      conversationId: input.conversationId,
      contactId: conversation?.contactId ?? null,
      primary: primaryAgent,
      text,
      metadata: conversation?.metadata,
    }).catch((err) => {
      logger.warn('Orkestrasi AI gagal, memakai agent utama', { conversationId: input.conversationId, error: err instanceof Error ? err.message : String(err) });
      return { agent: primaryAgent, handoff: null };
    });
    // Agent spesialis hasil serah terima juga punya jadwal sendiri.
    if (agent.id !== primaryAgent.id && !isWithinSchedule(agent.scheduleConfig)) return skipped('outside-schedule');

    // --- Aksi AI & routing: batas wewenang, eskalasi, aturan routing ---
    const routing = normalizeRoutingConfig(agent.routingConfig);
    const escalate = (reason: string, keyword?: string) =>
      escalateConversation({
        companyId: input.companyId,
        conversationId: input.conversationId,
        agentId: agent.id,
        config: routing,
        reason,
        keyword,
        agentVersion: agent.version,
        question: text,
      }).then(() => ({ replied: true, reason: `escalated:${reason}`, imagesSent: 0, imagesFailed: 0 }));

    const decision = decideRouting(routing, text);
    if (decision.kind === 'escalate') return escalate(decision.reason, decision.keyword);
    if (await aiReplyLimitReached(input.conversationId, routing.limits.maxAiReplies)) return escalate('reply-limit');

    let ruleReply: string | null = null;
    let ruleStopsAi = false;
    if (decision.kind === 'rules' && conversation) {
      const applied = await applyRoutingRules({
        companyId: input.companyId,
        conversationId: input.conversationId,
        contactId: conversation.contactId,
        agentId: agent.id,
        rules: decision.rules,
      });
      ruleReply = applied.replyMessage;
      ruleStopsAi = applied.stopAi;
    }
    if (ruleStopsAi && !ruleReply) {
      await setAiPaused(input.conversationId, true);
      return { replied: false, reason: 'routing-stop-ai', imagesSent: 0, imagesFailed: 0 };
    }
    const pacer = createPacer({
      channelId: channel.id,
      channelType: channel.type,
      conversationId: input.conversationId,
      target: (conversation?.contact.metadata as { whatsappId?: string } | null)?.whatsappId || conversation?.contact.phone || null,
      lid: (conversation?.contact.metadata as { lid?: string } | null)?.lid ?? null,
      behavior,
      startedAt,
    });
    pacer.begin();
    emitAiReplying(input, true);

    const messageServiceInstance = new MessageService();

    // Pesan sambutan hanya dikirim sekali, saat belum ada pesan keluar sama sekali.
    let welcomeSent = false;
    const welcome = agent.welcomeMessage?.trim();
    if (welcome) {
      const outboundCount = await prisma.message.count({
        where: { conversationId: input.conversationId, direction: 'OUTBOUND' },
      });
      if (outboundCount === 0) {
        try {
          // URL gambar di pesan sambutan dikirim sebagai gambar setelah teksnya.
          const parts = splitImageUrls([{ type: 'text', content: welcome }], new Set(extractImageUrls(welcome)));
          for (const part of parts) {
            if (!(await pacer.beforeSend(part.type === 'text' ? part.content : part.caption || ''))) {
              return { replied: welcomeSent, reason: 'human-takeover', welcomeSent, imagesSent: 0, imagesFailed: 0 };
            }
            await messageServiceInstance.sendMessage(input.companyId, input.conversationId, null,
              part.type === 'text'
                ? { type: 'TEXT', content: part.content }
                : { type: 'IMAGE', mediaUrl: part.url, fileName: part.title }, { source: 'AI', aiAgentId: agent.id });
          }
          welcomeSent = true;
        } catch (err) {
          logger.error('AI welcome message send failed', {
            companyId: input.companyId,
            channelId: input.channelId,
            conversationId: input.conversationId,
            agentId: agent.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    // Pesan transisi serah terima (dikirim atas nama agent baru).
    const transition = handoff?.rule.transitionMessage.trim();
    if (transition && !welcomeSent && (await pacer.beforeSend(transition))) {
      try {
        await messageServiceInstance.sendMessage(input.companyId, input.conversationId, null,
          { type: 'TEXT', content: transition }, { source: 'AI', aiAgentId: agent.id });
      } catch (err) {
        logger.error('Pesan transisi orkestrasi gagal dikirim', {
          conversationId: input.conversationId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Aturan routing dengan pesan tetap: dikirim menggantikan balasan AI.
    if (ruleReply) {
      let sent = false;
      if (await pacer.beforeSend(ruleReply)) {
        try {
          await messageServiceInstance.sendMessage(input.companyId, input.conversationId, null,
            { type: 'TEXT', content: ruleReply },
            { source: 'AI', aiAgentId: agent.id, aiMeta: { v: agent.version, q: text.slice(0, 300), rule: true } });
          sent = true;
        } catch (err) {
          logger.error('Pesan aturan routing gagal dikirim', {
            conversationId: input.conversationId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      await pacer.done();
      if (ruleStopsAi) await setAiPaused(input.conversationId, true);
      return { replied: sent || welcomeSent, reason: 'routing-reply', welcomeSent, imagesSent: 0, imagesFailed: 0 };
    }

    const pipeline = `${channel.name} ${channel.type}`;

    // --- Konteks & state percakapan (anti-loop) ---
    // Dimuat SETELAH pesan sambutan dikirim supaya sambutan ikut dihitung
    // sebagai jawaban sebelumnya (AI tidak boleh mengulanginya).
    const saver = normalizeTokenSaverConfig(agent.tokenSaverConfig);
    const history = await loadConversationHistory(input.conversationId, text, saver.historyMessages);
    const state = await readAiState(input.conversationId);
    const customerData = extractCustomerData(history, text);
    const previousReplies = await loadRecentAssistantReplies(input.conversationId, 2);
    const stateContext = buildConversationStateContext({ customerData, state });
    const conversationContext = handoff ? [stateContext, handoffContext(handoff)].filter(Boolean).join('\n\n') : stateContext;

    const agentConfig = {
      id: agent.id,
      provider: agent.provider,
      model: agent.model,
      apiKey: agent.apiKey,
      systemPrompt: agent.systemPrompt,
      welcomeMessage: agent.welcomeMessage,
      communicationStyle: agent.communicationStyle,
      conversationFlow: agent.conversationFlow,
      communicationRules: agent.communicationRules,
      additionalInstructions: agent.additionalInstructions,
      version: agent.version,
      temperature: agent.temperature,
      maxTokens: agent.maxTokens,
      tokenSaverConfig: agent.tokenSaverConfig,
    };
    const generate = (avoidRepeat?: string) =>
      aiAgentService.replyForAgent(input.companyId, agentConfig, {
        message: text,
        useKnowledge: flags.useKnowledge,
        useMedia: flags.useMedia,
        pipeline,
        history,
        conversationContext,
        avoidRepeat,
        allowEscalation: routing.escalation.enabled && routing.escalation.onAiUnsure,
      });

    let result: AiReplyResult;
    let repeated = false;
    let escalated = false;
    try {
      result = await generate();

      // Anti-loop deterministik: bandingkan dengan jawaban AI sebelumnya.
      // Template dari Knowledge Base (mis. rincian biaya) boleh dikirim ulang bila diminta lagi.
      const duplicateOf = result.fromKnowledgeTemplate ? null : findDuplicateReply(result.reply, previousReplies);
      if (duplicateOf) {
        repeated = true;
        logger.warn('AI reply mirip jawaban sebelumnya, menyusun ulang', {
          companyId: input.companyId,
          conversationId: input.conversationId,
          previousReplyChars: duplicateOf.length,
        });
        const retry = await generate(duplicateOf);
        if (retry.reply.trim() || retry.messages.length) result = retry;
      }

      if (!result.fromKnowledgeTemplate && findDuplicateReply(result.reply, previousReplies)) {
        // Tetap mengulang → jangan kirim jawaban duplikat; tawarkan admin.
        escalated = true;
        logger.warn('AI masih mengulang jawaban, dialihkan ke eskalasi admin', {
          companyId: input.companyId,
          conversationId: input.conversationId,
        });
        result = {
          ...result,
          reply: ESCALATION_REPLY,
          messages: [{ type: 'text', content: ESCALATION_REPLY }],
        };
      }
    } catch (err) {
      const status = (err as { statusCode?: number })?.statusCode ?? 0;
      // Rate limit / provider sibuk / timeout: masih sempat dibalas setelah jendela limit lewat.
      // (502 dipakai juga untuk error permanen seperti parameter tidak didukung, jadi tidak ikut.)
      const transient = status === 429 || status === 504;
      const willRetry = transient && (input.retry ?? 0) < LATE_RETRIES;
      logger.error('AI auto-reply generation failed', {
        companyId: input.companyId,
        channelId: input.channelId,
        conversationId: input.conversationId,
        agentId: agent.id,
        retry: input.retry ?? 0,
        willRetry,
        error: err instanceof Error ? err.message : String(err),
      });
      if (willRetry) {
        const delay = LATE_RETRY_MS * ((input.retry ?? 0) + 1);
        setTimeout(() => {
          void this.maybeAutoReply({ ...input, retry: (input.retry ?? 0) + 1 })
            .catch(e => logger.error('AI auto-reply retry failed', e));
        }, delay).unref?.();
      } else {
        notifyReplyFailed(input, err instanceof Error ? err.message : String(err));
      }
      await pacer.done();
      return { replied: false, reason: 'generation-failed', welcomeSent, imagesSent: 0, imagesFailed: 0 };
    }

    // AI menandai tidak yakin / di luar wewenang → serahkan ke admin.
    if (result.escalate) {
      await pacer.done();
      return escalate('ai-unsure');
    }

    // Kirim berurutan sesuai output AI: teks dulu, lalu gambar.
    // Gambar yang gagal tidak membatalkan pesan lain.
    let imagesSent = 0;
    let imagesFailed = 0;
    let textSent = false;
    // Data Evaluasi AI, ditempel di pesan teks pertama balasan ini.
    const aiMeta = {
      v: agent.version,
      q: text.slice(0, 300),
      kb: result.matchedKnowledge?.length ?? 0,
      kbTitles: (result.matchedKnowledge ?? []).slice(0, 3),
      tpl: Boolean(result.fromKnowledgeTemplate),
      rep: repeated,
      ...(escalated ? { esc: 'repeat-loop' } : {}),
    };

    for (const item of result.messages) {
      const preview = item.type === 'text' ? item.content.trim() : item.caption || '';
      if (item.type === 'text' && !preview) continue;
      if (!(await pacer.beforeSend(preview))) {
        logger.info('AI auto-reply dihentikan: percakapan diambil alih manusia', { conversationId: input.conversationId });
        break;
      }
      try {
        if (item.type === 'text') {
          const content = item.content.trim();
          if (!content) continue;
          await messageServiceInstance.sendMessage(input.companyId, input.conversationId, null, {
            type: 'TEXT',
            content,
          }, { source: 'AI', aiAgentId: agent.id, ...(textSent ? {} : { aiMeta }) });
          textSent = true;
        } else {
          await messageServiceInstance.sendMessage(input.companyId, input.conversationId, null, {
            type: 'IMAGE',
            mediaUrl: item.url,
            content: item.caption || undefined,
            fileName: item.title,
          }, { source: 'AI', aiAgentId: agent.id });
          imagesSent += 1;
        }
      } catch (err) {
        if (item.type === 'image') {
          imagesFailed += 1;
          logger.error('AI auto-reply image send failed', {
            companyId: input.companyId,
            channelId: input.channelId,
            conversationId: input.conversationId,
            mediaUrl: item.url,
            mediaId: item.mediaId,
            error: err instanceof Error ? err.message : String(err),
          });
        } else {
          logger.error('AI auto-reply text send failed', {
            companyId: input.companyId,
            channelId: input.channelId,
            conversationId: input.conversationId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    await pacer.done();

    // State diperbarui setelah balasan berhasil diproses. Ini yang membuat
    // percakapan berikutnya tahu data & topik yang sudah diberikan.
    if (textSent || imagesSent > 0) {
      try {
        await mergeAiState(input.conversationId, {
          customerData: { ...(state.customerData ?? {}), ...customerData },
          answeredTopics: mergeTopics(state.answeredTopics, result.matchedKnowledge ?? []),
          lastReplySignature: normalizeText(result.reply).slice(0, 400),
          lastReplyAt: new Date().toISOString(),
          repeatCount: repeated ? (state.repeatCount ?? 0) + 1 : 0,
          ...(escalated ? { escalationOfferedAt: new Date().toISOString() } : {}),
        });
      } catch (err) {
        logger.error('Gagal menyimpan state percakapan AI', {
          companyId: input.companyId,
          conversationId: input.conversationId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    logger.info('AI auto-reply processed', {
      companyId: input.companyId,
      channelId: input.channelId,
      conversationId: input.conversationId,
      agentId: agent.id,
      welcomeSent,
      textSent,
      imagesSent,
      imagesFailed,
      usedKnowledge: result.usedKnowledge,
      repeated,
      escalated,
    });

    return { replied: textSent || imagesSent > 0 || welcomeSent, welcomeSent, imagesSent, imagesFailed, result };
  }
}

export const aiAutoReplyService = new AiAutoReplyService();
