import prisma from '../../config/database';
import { WhatsAppService } from '../channel/whatsapp.service';
import { whatsAppUnofficialService } from '../channel/whatsapp-unofficial.service';
import { createError } from '../../middlewares/error.middleware';
import { getIO } from '../../sockets/socket.server';
import { markHumanActivity } from '../ai-agent/ai-takeover';
import { syncDealOwner } from '../crm/deal-owner';
import { trackOutbound, MessageSource } from '../conversation/conversation-tracking';

const whatsappService = new WhatsAppService();

interface SendOptions {
  source: MessageSource;
  aiAgentId?: string;
  aiMeta?: Record<string, unknown>;
  /** Kanal resmi: kirim template yang disetujui; `content` hanya dicatat di riwayat. */
  template?: { name: string; language: string; params: string[] };
}

export class MessageService {
  async getMessages(conversationId: string, page = 1, limit = 50) {
    // Halaman 1 harus berisi pesan TERBARU (termasuk yang dikirim dari HP),
    // bukan 50 pesan paling lama. Urutan desc diambil dulu, lalu dibalik
    // supaya tetap tampil kronologis (lama → baru) di chat window.
    const perPage = Math.min(Math.max(limit, 1), 200);
    const currentPage = Math.max(page, 1);
    const skip = (currentPage - 1) * perPage;
    const [messages, total] = await Promise.all([
      prisma.message.findMany({
        where: { conversationId },
        include: { sender: { select: { id: true, name: true, avatar: true } }, attachments: true },
        orderBy: { sentAt: 'desc' },
        skip,
        take: perPage,
      }),
      prisma.message.count({ where: { conversationId } }),
    ]);
    return { messages: messages.reverse(), total, page: currentPage, limit: perPage };
  }

  /**
   * `source` menandai asal pesan keluar (AI / BROADCAST / SYSTEM). Pesan dari
   * agen (senderId terisi) selalu AGENT, jadi klien tidak bisa memalsukannya.
   */
  async sendMessage(companyId: string, conversationId: string, senderId: string | null, body: {
    type: string; content?: string; mediaUrl?: string; fileName?: string;
  }, source: MessageSource | SendOptions = 'SYSTEM') {
    const opts: SendOptions = typeof source === 'string' ? { source } : source;
    const msgSource: MessageSource = senderId ? 'AGENT' : opts.source;
    // aiAgentId dipakai analytics untuk breakdown per AI Agent; aiMeta untuk Evaluasi AI.
    const metadata = {
      source: msgSource,
      ...(msgSource === 'AI' && opts.aiAgentId ? { aiAgentId: opts.aiAgentId } : {}),
      // JSON round-trip: buang nilai undefined & jadikan tipe JSON Prisma.
      ...(msgSource === 'AI' && opts.aiMeta ? { ai: JSON.parse(JSON.stringify(opts.aiMeta)) as Record<string, string | number | boolean | string[]> } : {}),
    };
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, companyId },
      include: { contact: true, channel: true },
    });
    if (!conversation) throw createError('Conversation not found', 404);

    const { type, content, mediaUrl, fileName } = body;
    const contact = conversation.contact;
    const phone = contact.phone;
    if (!phone) throw createError('Contact has no phone number', 400);

    const contactMeta = contact.metadata as { whatsappId?: string } | null;
    const whatsappId = contactMeta?.whatsappId;

    let wamid: string | undefined;

    try {
      if (conversation.channel.type === 'WHATSAPP_UNOFFICIAL') {
        const target = whatsappId || phone;
        if (type === 'TEXT' && content) {
          const res = await whatsAppUnofficialService.sendTextMessage(conversation.channelId, target, content);
          wamid = res.id;
        } else if (type === 'IMAGE' && mediaUrl) {
          const res = await whatsAppUnofficialService.sendImageMessage(conversation.channelId, target, mediaUrl, content);
          wamid = res.id;
        } else if (type === 'DOCUMENT' && mediaUrl && fileName) {
          const res = await whatsAppUnofficialService.sendDocumentMessage(conversation.channelId, target, mediaUrl, fileName, content);
          wamid = res.id;
        }
      } else {
        if (opts.template) {
          const { name, language, params } = opts.template;
          const components = [
            ...(type === 'IMAGE' && mediaUrl ? [{ type: 'header', parameters: [{ type: 'image', image: { link: mediaUrl } }] }] : []),
            { type: 'body', parameters: params.map(text => ({ type: 'text', text })) },
          ];
          const res = await whatsappService.sendTemplateMessage(conversation.channelId, phone, name, language, components);
          wamid = res.messages?.[0]?.id;
        } else if (type === 'TEXT' && content) {
          const res = await whatsappService.sendTextMessage(conversation.channelId, phone, content);
          wamid = res.messages?.[0]?.id;
        } else if (type === 'IMAGE' && mediaUrl) {
          const res = await whatsappService.sendImageMessage(conversation.channelId, phone, mediaUrl, content);
          wamid = res.messages?.[0]?.id;
        } else if (type === 'DOCUMENT' && mediaUrl && fileName) {
          const res = await whatsappService.sendDocumentMessage(conversation.channelId, phone, mediaUrl, fileName, content);
          wamid = res.messages?.[0]?.id;
        }
      }
    } catch (err: any) {
      const msg = await prisma.message.create({
        data: { conversationId, senderId, direction: 'OUTBOUND', type: type as any, content, mediaUrl, fileName, wamid, status: 'FAILED', metadata },
      });
      throw createError(`WhatsApp send failed: ${err.message}`, 502);
    }

    const message = await prisma.message.create({
      data: { conversationId, senderId, direction: 'OUTBOUND', type: type as any, content, mediaUrl, fileName, wamid, status: 'SENT', metadata },
      include: { sender: { select: { id: true, name: true, avatar: true } } },
    });

    await prisma.conversation.update({
      where: { id: conversationId },
      data: { lastMessage: content || fileName || 'Media', lastMessageAt: new Date() },
    });

    await trackOutbound(conversationId, msgSource, content, message.id).catch(() => undefined);

    // Agen yang membalas chat tanpa penugasan menjadi pemilik deal (admin tidak, supaya bantuan sesekali tidak mengklaim).
    if (senderId) {
      void prisma.user.findUnique({ where: { id: senderId }, select: { role: true } })
        .then(u => syncDealOwner(conversationId, u?.role === 'AGENT' ? senderId : null)).catch(() => undefined);
    }

    const io = getIO();
    io.to(`company:${companyId}`).emit('message:new', { conversationId, message });

    // Balasan dari agen manusia (senderId terisi) → AI dijeda untuk percakapan ini.
    if (senderId) await markHumanActivity(conversationId, companyId).catch(() => undefined);

    return message;
  }
}
