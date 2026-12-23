import prisma from '../../config/database';
import { getIO } from '../../sockets/socket.server';
import logger from '../../utils/logger';

/** Pengaturan perilaku balasan AI per kanal, disimpan di `channel.metadata.aiBehavior`. */
export interface AiBehavior {
  /** Jeda acak (detik) sejak pesan masuk sebelum AI mulai membalas. */
  replyDelayMin: number;
  replyDelayMax: number;
  /** Jarak (detik) antar percakapan saat banyak chat masuk bersamaan. 0 = balas serentak. */
  queueGap: number;
  /** Tampilkan "sedang mengetik..." di WhatsApp sebelum tiap balasan dikirim. */
  typingIndicator: boolean;
  /** Kecepatan mengetik (karakter/detik) untuk menghitung lama animasi mengetik. */
  typingSpeed: number;
  /** AI berhenti membalas saat manusia (agen) membalas/mengetik di percakapan. */
  humanTakeover: boolean;
  /** Lama AI dijeda setelah aktivitas manusia (menit). 0 = sampai diaktifkan lagi manual. */
  takeoverMinutes: number;
  /** Saat jeda habis, AI langsung membalas pesan pelanggan yang belum terjawab. */
  resumeReplyPending: boolean;
}

const num = (v: unknown, def: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export function aiBehaviorOf(channelMetadata: unknown): AiBehavior {
  const b = ((channelMetadata as any)?.aiBehavior ?? {}) as Partial<AiBehavior>;
  const replyDelayMin = num(b.replyDelayMin, 2, 0, 120);
  return {
    replyDelayMin,
    replyDelayMax: Math.max(replyDelayMin, num(b.replyDelayMax, 5, 0, 120)),
    queueGap: num(b.queueGap, 5, 0, 60),
    typingIndicator: b.typingIndicator !== false,
    typingSpeed: num(b.typingSpeed, 15, 3, 100),
    humanTakeover: b.humanTakeover !== false,
    takeoverMinutes: num(b.takeoverMinutes, 30, 0, 7 * 24 * 60),
    resumeReplyPending: b.resumeReplyPending !== false,
  };
}

/** `aiPausedUntil` di metadata percakapan: ISO date, atau 'manual' (sampai diaktifkan lagi). */
export function isAiPaused(conversationMetadata: unknown): boolean {
  const until = (conversationMetadata as any)?.aiPausedUntil;
  if (!until) return false;
  if (until === 'manual') return true;
  return new Date(until).getTime() > Date.now();
}

async function writePause(conversationId: string, value: string | null) {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { companyId: true, metadata: true },
  });
  if (!conv) return null;
  const meta = { ...((conv.metadata as Record<string, unknown> | null) ?? {}), aiPausedUntil: value };
  await prisma.conversation.update({ where: { id: conversationId }, data: { metadata: meta as any } });
  getIO().to(`company:${conv.companyId}`).emit('conversation:ai-status', {
    conversationId,
    aiPausedUntil: value,
  });
  return value;
}

/**
 * Dipanggil saat manusia membalas / mengetik di percakapan. Kalau kanal
 * mengaktifkan human takeover, AI dijeda untuk percakapan ini.
 */
export async function markHumanActivity(conversationId: string, companyId?: string) {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { companyId: true, metadata: true, channel: { select: { metadata: true } } },
  });
  if (!conv || (companyId && conv.companyId !== companyId)) return;
  const behavior = aiBehaviorOf(conv.channel.metadata);
  if (!behavior.humanTakeover) return;

  const next = behavior.takeoverMinutes > 0
    ? new Date(Date.now() + behavior.takeoverMinutes * 60_000).toISOString()
    : 'manual';
  // Jangan menulis ulang tiap ketikan kalau jeda manual sudah aktif.
  if ((conv.metadata as any)?.aiPausedUntil === 'manual' && next === 'manual') return;
  await writePause(conversationId, next);
}

/**
 * Jeda / lanjutkan AI secara manual dari dashboard.
 * `minutes` > 0 = jeda sementara, AI aktif lagi otomatis setelahnya; kosong = sampai diaktifkan lagi.
 */
export function setAiPaused(conversationId: string, paused: boolean, minutes?: number | null) {
  if (!paused) return writePause(conversationId, null);
  const mins = Number(minutes);
  const value = Number.isFinite(mins) && mins > 0
    ? new Date(Date.now() + Math.min(mins, 7 * 24 * 60) * 60_000).toISOString()
    : 'manual';
  return writePause(conversationId, value);
}

// ---------------------------------------------------------------------------
// AI aktif lagi otomatis setelah jeda sementara habis.
// ---------------------------------------------------------------------------

const RESUME_TICK_MS = 30_000;
/** Jeda yang sudah lama habis (mis. server mati) hanya dibersihkan, tanpa membalas. */
const RESUME_REPLY_GRACE_MS = 10 * 60_000;
/** Pesan pelanggan yang lebih tua dari ini tidak dibalas saat AI aktif lagi. */
const PENDING_MAX_AGE_MS = 24 * 60 * 60_000;
let resumeTimer: NodeJS.Timeout | null = null;
let resumeRunning = false;

export function startAiResumeWatcher() {
  if (resumeTimer) return;
  resumeTimer = setInterval(() => {
    if (resumeRunning) return;
    resumeRunning = true;
    resumeExpiredPauses()
      .catch(err => logger.warn('AI resume watcher gagal', err))
      .finally(() => { resumeRunning = false; });
  }, RESUME_TICK_MS);
  resumeTimer.unref?.();
}

async function resumeExpiredPauses() {
  // Jeda sementara disimpan sebagai tanggal ISO (mengandung 'T'); 'manual' tidak ikut.
  const rows = await prisma.conversation.findMany({
    where: { metadata: { path: '$.aiPausedUntil', string_contains: 'T' } },
    select: { id: true, metadata: true },
    take: 500,
  });
  const now = Date.now();
  for (const row of rows) {
    const until = (row.metadata as any)?.aiPausedUntil;
    if (typeof until !== 'string') continue;
    const at = new Date(until).getTime();
    if (!Number.isFinite(at) || at > now) continue;
    try {
      await resumeConversation(row.id, until, now - at <= RESUME_REPLY_GRACE_MS);
    } catch (err) {
      logger.warn(`Gagal mengaktifkan AI lagi untuk percakapan ${row.id}`, err);
    }
  }
}

async function resumeConversation(conversationId: string, expectedUntil: string, allowReply: boolean) {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { companyId: true, channelId: true, status: true, metadata: true, channel: { select: { metadata: true } } },
  });
  // Jeda sudah diubah (diperpanjang / manual) sejak dibaca: jangan sentuh.
  if (!conv || (conv.metadata as any)?.aiPausedUntil !== expectedUntil) return;
  await writePause(conversationId, null);
  logger.info(`AI aktif lagi otomatis untuk percakapan ${conversationId}`);

  if (!allowReply || conv.status === 'CLOSED') return;
  if (!aiBehaviorOf(conv.channel.metadata).resumeReplyPending) return;

  // Balas hanya kalau pesan terakhir dari pelanggan dan belum dijawab siapa pun.
  const last = await prisma.message.findFirst({
    where: { conversationId },
    orderBy: { sentAt: 'desc' },
    select: { direction: true, type: true, content: true, sentAt: true },
  });
  const text = last?.content?.trim();
  if (!last || last.direction !== 'INBOUND' || last.type !== 'TEXT' || !text) return;
  if (Date.now() - last.sentAt.getTime() > PENDING_MAX_AGE_MS) return;

  // Dynamic import: ai-auto-reply mengimpor modul ini (hindari circular).
  const { aiAutoReplyService } = await import('./ai-auto-reply.service');
  await aiAutoReplyService.maybeAutoReply({ companyId: conv.companyId, channelId: conv.channelId, conversationId, text });
}
