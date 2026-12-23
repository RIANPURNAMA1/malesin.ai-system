import axios from 'axios';
import prisma from '../../config/database';
import { decrypt } from '../../utils/encryption';
import * as zernio from './zernio.client';

const WA_BASE = process.env.WHATSAPP_BASE_URL || 'https://graph.facebook.com';
const WA_VERSION = process.env.WHATSAPP_API_VERSION || 'v25.0';

/**
 * WhatsApp Cloud API resmi. Kanal bisa terhubung langsung ke Meta (token manual)
 * atau lewat Zernio (`metadata.provider = 'ZERNIO'`); bentuk balasan sama untuk
 * keduanya (`messages[0].id` = wamid).
 */
export class WhatsAppService {
  private async loadChannel(channelId: string) {
    const channel = await prisma.channel.findUnique({ where: { id: channelId } });
    if (!channel) throw new Error('Channel not found');
    return channel;
  }

  /** accountId Zernio kalau kanal memakai Zernio, selain itu null. */
  private async zernioAccount(channelId: string): Promise<string | null> {
    const channel = await this.loadChannel(channelId);
    return zernio.zernioMeta(channel.metadata)?.zernioAccountId ?? null;
  }

  /** conversationId Zernio yang tersimpan dari webhook masuk (lihat zernio.handler). */
  private async zernioConversation(channelId: string, to: string): Promise<string | undefined> {
    const conv = await prisma.conversation.findFirst({
      where: { channelId, contact: { phone: to } },
      orderBy: { updatedAt: 'desc' },
      select: { metadata: true },
    });
    return (conv?.metadata as { zernioConversationId?: string } | null)?.zernioConversationId;
  }

  private async getClient(channelId: string) {
    const channel = await this.loadChannel(channelId);
    if (!channel.accessToken) throw new Error('Channel token not configured');
    const token = decrypt(channel.accessToken);
    return { channel, token };
  }

  private async postMeta(channelId: string, payload: Record<string, unknown>) {
    const { channel, token } = await this.getClient(channelId);
    const res = await axios.post(
      `${WA_BASE}/${WA_VERSION}/${channel.phoneNumberId}/messages`,
      { messaging_product: 'whatsapp', recipient_type: 'individual', ...payload },
      { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
    );
    return res.data;
  }

  async sendTextMessage(channelId: string, to: string, text: string) {
    const accountId = await this.zernioAccount(channelId);
    if (accountId) return zernio.sendMessage(accountId, to, { message: text }, await this.zernioConversation(channelId, to));
    return this.postMeta(channelId, { to, type: 'text', text: { body: text, preview_url: false } });
  }

  async sendImageMessage(channelId: string, to: string, imageUrl: string, caption?: string) {
    const accountId = await this.zernioAccount(channelId);
    if (accountId) return zernio.sendMessage(accountId, to, { message: caption, attachmentUrl: imageUrl, attachmentType: 'image' }, await this.zernioConversation(channelId, to));
    return this.postMeta(channelId, { to, type: 'image', image: { link: imageUrl, caption } });
  }

  async sendDocumentMessage(channelId: string, to: string, documentUrl: string, filename: string, caption?: string) {
    const accountId = await this.zernioAccount(channelId);
    if (accountId) return zernio.sendMessage(accountId, to, { message: caption, attachmentUrl: documentUrl, attachmentType: 'file' }, await this.zernioConversation(channelId, to));
    return this.postMeta(channelId, { to, type: 'document', document: { link: documentUrl, filename, caption } });
  }

  async sendTemplateMessage(channelId: string, to: string, templateName: string, languageCode: string, components?: unknown[]) {
    const accountId = await this.zernioAccount(channelId);
    if (accountId) return zernio.sendTemplate(accountId, to, templateName, languageCode, bodyParams(components), headerImageLink(components));
    return this.postMeta(channelId, { to, type: 'template', template: { name: templateName, language: { code: languageCode }, components } });
  }

  async markAsRead(channelId: string, messageId: string) {
    // Zernio menandai dibaca lewat inbox-nya sendiri; tidak ada padanan langsung.
    if (await this.zernioAccount(channelId)) return;
    const { channel, token } = await this.getClient(channelId);
    await axios.post(
      `${WA_BASE}/${WA_VERSION}/${channel.phoneNumberId}/messages`,
      { messaging_product: 'whatsapp', status: 'read', message_id: messageId },
      { headers: { Authorization: `Bearer ${token}` } }
    );
  }
}

function headerImageLink(components?: unknown[]): string | undefined {
  for (const c of (components ?? []) as Array<{ parameters?: Array<{ image?: { link?: string } }> }>) {
    for (const p of c.parameters ?? []) if (p.image?.link) return p.image.link;
  }
  return undefined;
}

/** Ambil parameter teks dari komponen template format Meta → array datar untuk Zernio. */
function bodyParams(components?: unknown[]): string[] {
  const out: string[] = [];
  for (const c of (components ?? []) as Array<{ parameters?: Array<{ type?: string; text?: string }> }>) {
    for (const p of c.parameters ?? []) if (p.type === 'text' && typeof p.text === 'string') out.push(p.text);
  }
  return out;
}
