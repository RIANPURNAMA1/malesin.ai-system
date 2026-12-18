import { Request, Response } from 'express';
import prisma from '../../config/database';
import logger from '../../utils/logger';
import { applyMessageStatus, OutboundStatus } from '../message/message-status';
import { downloadMedia, verifySignature } from '../channel/zernio.client';
import { processIncomingMessage, WAMessage } from './webhook.handler';

/**
 * Webhook Zernio (format v1, dibuat lewat POST /v1/webhooks/settings).
 * Ditandatangani dengan X-Zernio-Signature = hex HMAC-SHA256(raw body, ZERNIO_WEBHOOK_SECRET).
 * Event yang dipakai: message.received, message.sent/delivered/read/failed.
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
  account?: { accountId?: string; id?: string };
  message?: {
    platform?: string;
    conversationId?: string;
    platformMessageId?: string;
    direction?: string;
    text?: string | null;
    attachments?: ZernioAttachment[];
    sender?: { id?: string; phoneNumber?: string; name?: string };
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
    const msg = evt.message;
    const accountId = evt.account?.accountId ?? evt.account?.id;
    if (!msg || !accountId || msg.platform !== 'whatsapp') return;

    const channel = await prisma.channel.findFirst({
      where: { type: 'WHATSAPP', isActive: true, metadata: { path: '$.zernioAccountId', equals: accountId } },
      select: { id: true, companyId: true },
    });
    if (!channel) return logger.warn(`Zernio webhook: kanal untuk akun ${accountId} tidak ditemukan`);

    const status = STATUS[evt.event ?? ''];
    if (status) {
      if (msg.platformMessageId) await applyMessageStatus(channel.companyId, msg.platformMessageId, status);
      return;
    }

    if (evt.event === 'message.received' && msg.direction === 'incoming') {
      await handleInbound(channel.id, channel.companyId, msg);
    }
  } catch (err) {
    logger.error('Zernio webhook processing error', err);
  }
}

async function handleInbound(channelId: string, companyId: string, msg: NonNullable<ZernioEvent['message']>) {
  const from = (msg.sender?.phoneNumber || msg.sender?.id || '').replace(/\D/g, '');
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

  await processIncomingMessage(channelId, companyId, waMsg, { mediaUrl, senderName: msg.sender?.name });

  // Simpan conversationId Zernio supaya balasan dikirim ke percakapan yang sama.
  if (msg.conversationId) {
    const saved = await prisma.message.findUnique({
      where: { wamid: msg.platformMessageId },
      select: { conversation: { select: { id: true, metadata: true } } },
    });
    const conv = saved?.conversation;
    const meta = (conv?.metadata ?? {}) as Record<string, unknown>;
    if (conv && meta.zernioConversationId !== msg.conversationId) {
      await prisma.conversation.update({
        where: { id: conv.id },
        data: { metadata: { ...meta, zernioConversationId: msg.conversationId } },
      });
    }
  }
}
