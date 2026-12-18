import { Request, Response } from 'express';
import prisma from '../../config/database';
import logger from '../../utils/logger';
import { applyMessageStatus, OutboundStatus } from '../message/message-status';
import { downloadMedia, verifySignature } from '../channel/zernio.client';
import { processIncomingMessage, WAMessage } from './webhook.handler';
import { getIO } from '../../sockets/socket.server';
import { markHumanActivity } from '../ai-agent/ai-takeover';
import { trackOutbound } from '../conversation/conversation-tracking';
import { handleInstagramComment, ZernioComment } from '../channel/comment-dm';

/**
 * Webhook Zernio (format v1, dibuat lewat POST /v1/webhooks/settings).
 * Ditandatangani dengan X-Zernio-Signature = hex HMAC-SHA256(raw body, ZERNIO_WEBHOOK_SECRET).
 * Event yang dipakai: message.received, message.sent/delivered/read/failed (WhatsApp & Instagram),
 * comment.received (Instagram → aturan Komentar ke DM).
 */

const STATUS: Record<string, OutboundStatus> = {
  'message.sent': 'SENT',
  'message.delivered': 'DELIVERED',
  'message.read': 'READ',
  'message.failed': 'FAILED',
};

// Pengiriman at-least-once: buang event yang sudah diproses (cukup di memori;
// pesan masuk juga sudah di-dedupe lewat wamid unik).
const seen = new Set<string>();
function firstTime(id?: string): boolean {
  if (!id) return true;
  if (seen.has(id)) return false;
  seen.add(id);
  if (seen.size > 5000) seen.delete(seen.values().next().value as string);
  return true;
}

interface ZernioAttachment { type?: string; url?: string; mimeType?: string }
interface ZernioEvent {
  id?: string;
  event?: string;
  /** Asal kirim WhatsApp pada message.sent: whatsapp_business_app = dari aplikasi di HP (coexistence). */
  source?: string;
  conversation?: { id?: string; participantId?: string; participantName?: string };
  account?: { accountId?: string; id?: string };
  comment?: ZernioComment;
  post?: { permalink?: string };
  message?: {
    platform?: string;
    conversationId?: string;
    platformMessageId?: string;
    direction?: string;
    text?: string | null;
    attachments?: ZernioAttachment[];
    sender?: { id?: string; phoneNumber?: string; name?: string; username?: string };
    sentAt?: string;
  };
}

export async function handleZernioWebhook(req: Request, res: Response) {
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!verifySignature(raw, req.get('X-Zernio-Signature'))) return res.sendStatus(401);
  res.sendStatus(200); // Zernio minta 2xx dalam 5 detik; proses di belakang.

  const evt = req.body as ZernioEvent;
  if (!firstTime(evt.id ?? req.get('X-Zernio-Event-Id'))) return;

  try {
    const accountId = evt.account?.accountId ?? evt.account?.id;
    if (!accountId) return;

    // Komentar Instagram → aturan Komentar ke DM.
    if (evt.event === 'comment.received') {
      if ((evt.comment as { platform?: string } | undefined)?.platform !== 'instagram' || !evt.comment) return;
      const igChannel = await findChannel('INSTAGRAM', accountId, true);
      if (igChannel) await handleInstagramComment(igChannel, accountId, evt.comment, evt.post);
      return;
    }

    const msg = evt.message;
    const type = msg?.platform === 'whatsapp' ? 'WHATSAPP' : msg?.platform === 'instagram' ? 'INSTAGRAM' : null;
    if (!msg || !type) return;

    const channel = await findChannel(type, accountId);
    if (!channel) return logger.warn(`Zernio webhook: kanal untuk akun ${accountId} tidak ditemukan`);

    // Balasan yang diketik langsung di aplikasi WhatsApp Business (coexistence): catat di inbox.
    if (evt.event === 'message.sent' && evt.source === 'whatsapp_business_app') {
      await handlePhoneEcho(channel.id, channel.companyId, evt);
      return;
    }

    const status = STATUS[evt.event ?? ''];
    if (status) {
      if (msg.platformMessageId) {
        await applyMessageStatus(channel.companyId, msg.platformMessageId, status);
        // Pesan pertama yang kita buka sendiri (mis. DM dari komentar): simpan id percakapan Zernio-nya.
        if (msg.conversationId) await rememberZernioConversation(msg.platformMessageId, msg.conversationId);
      }
      return;
    }

    if (evt.event === 'message.received' && msg.direction === 'incoming') {
      await handleInbound(channel.id, channel.companyId, msg, type);
    }
  } catch (err) {
    logger.error('Zernio webhook processing error', err);
  }
}

async function findChannel(type: 'WHATSAPP' | 'INSTAGRAM', accountId: string, withMeta = false) {
  return prisma.channel.findFirst({
    where: { type, isActive: true, metadata: { path: '$.zernioAccountId', equals: accountId } },
    select: { id: true, companyId: true, metadata: withMeta },
  });
}

async function handleInbound(channelId: string, companyId: string, msg: NonNullable<ZernioEvent['message']>, type: 'WHATSAPP' | 'INSTAGRAM') {
  // WhatsApp: nomor telepon. Instagram: id pengguna (IGSID) dipakai sebagai "phone" kontak, sama seperti integrasi IG langsung.
  const from = type === 'WHATSAPP'
    ? (msg.sender?.phoneNumber || msg.sender?.id || '').replace(/\D/g, '')
    : (msg.sender?.id || '').trim();
  if (!from || !msg.platformMessageId) return;

  const att = msg.attachments?.[0];
  const KIND: Record<string, 'image' | 'video' | 'audio' | 'document' | undefined> = {
    image: 'image', video: 'video', audio: 'audio', file: 'document', document: 'document',
  };
  const kind = KIND[att?.type ?? ''];
  const caption = msg.text ?? undefined;

  const waMsg: WAMessage = {
    id: msg.platformMessageId,
    from,
    timestamp: String(Math.floor(new Date(msg.sentAt ?? Date.now()).getTime() / 1000)),
    type: kind ?? 'text',
    ...(kind === 'image' ? { image: { id: '', caption, mime_type: att?.mimeType ?? '' } } : {}),
    ...(kind === 'video' ? { video: { id: '', caption, mime_type: att?.mimeType ?? '' } } : {}),
    ...(kind === 'audio' ? { audio: { id: '', mime_type: att?.mimeType ?? '' } } : {}),
    ...(kind === 'document' ? { document: { id: '', caption, filename: 'dokumen', mime_type: att?.mimeType ?? '' } } : {}),
    ...(!kind ? { text: { body: caption ?? '' } } : {}),
  };

  // Media WhatsApp dihapus Meta setelah beberapa waktu: unduh sekarang ke storage sendiri.
  let mediaUrl: string | undefined;
  if (kind && att?.url) {
    try {
      const rel = await downloadMedia(att.url, companyId, att.mimeType);
      const base = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
      mediaUrl = `${base}/uploads/${rel}`;
    } catch (err) {
      logger.warn(`Gagal mengunduh media Zernio ${msg.platformMessageId}`, err);
    }
  }

  const senderName = type === 'INSTAGRAM' && msg.sender?.username ? `@${msg.sender.username}` : msg.sender?.name;
  await processIncomingMessage(channelId, companyId, waMsg, { mediaUrl, senderName, sourceChannel: type });

  // Simpan conversationId Zernio supaya balasan dikirim ke percakapan yang sama.
  if (msg.conversationId) await rememberZernioConversation(msg.platformMessageId, msg.conversationId);
}

/** Simpan id percakapan Zernio di percakapan Malesin yang memuat pesan `wamid`. */
async function rememberZernioConversation(wamid: string, zernioConversationId: string) {
  const saved = await prisma.message.findUnique({
    where: { wamid },
    select: { conversation: { select: { id: true, metadata: true } } },
  });
  const conv = saved?.conversation;
  const meta = (conv?.metadata ?? {}) as Record<string, unknown>;
  if (conv && meta.zernioConversationId !== zernioConversationId) {
    await prisma.conversation.update({
      where: { id: conv.id },
      data: { metadata: { ...meta, zernioConversationId } },
    });
  }
}

/**
 * Pesan keluar yang dikirim dari HP (aplikasi WhatsApp Business) pada nomor coexistence.
 * Disimpan sebagai OUTBOUND supaya terlihat di inbox, dan AI dijeda (human takeover).
 */
async function handlePhoneEcho(channelId: string, companyId: string, evt: ZernioEvent) {
  const msg = evt.message;
  if (!msg?.platformMessageId) return;
  if (await prisma.message.findUnique({ where: { wamid: msg.platformMessageId }, select: { id: true } })) return;

  // Cari percakapan: lewat conversationId Zernio yang tersimpan, lalu lewat nomor pelanggan.
  let conversation = msg.conversationId
    ? await prisma.conversation.findFirst({
        where: { channelId, metadata: { path: '$.zernioConversationId', equals: msg.conversationId } },
        select: { id: true, metadata: true },
      })
    : null;
  const phone = (evt.conversation?.participantId || '').replace(/\D/g, '');
  if (!conversation && phone) {
    conversation = await prisma.conversation.findFirst({
      where: { channelId, contact: { phone } },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, metadata: true },
    });
  }
  if (!conversation) {
    return logger.info(`Zernio echo ${msg.platformMessageId}: percakapan belum ada di Malesin, dilewati`);
  }

  const att = msg.attachments?.[0];
  const type = att?.type === 'image' ? 'IMAGE' : att?.type === 'video' ? 'VIDEO' : att?.type === 'audio' ? 'AUDIO' : att ? 'DOCUMENT' : 'TEXT';
  const content = msg.text ?? undefined;
  const message = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      direction: 'OUTBOUND',
      type,
      content,
      mediaUrl: att?.url,
      wamid: msg.platformMessageId,
      status: 'SENT',
      metadata: { source: 'DEVICE', via: 'whatsapp_business_app' },
    },
    include: { sender: { select: { id: true, name: true, avatar: true } } },
  });

  const meta = (conversation.metadata ?? {}) as Record<string, unknown>;
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      lastMessage: content || 'Media',
      lastMessageAt: new Date(),
      ...(msg.conversationId && meta.zernioConversationId !== msg.conversationId
        ? { metadata: { ...meta, zernioConversationId: msg.conversationId } }
        : {}),
    },
  });

  await trackOutbound(conversation.id, 'DEVICE', content, message.id).catch(() => undefined);
  getIO().to(`company:${companyId}`).emit('message:new', { conversationId: conversation.id, message });
  // Manusia membalas dari HP → AI berhenti dulu untuk percakapan ini.
  await markHumanActivity(conversation.id, companyId).catch(() => undefined);
}
