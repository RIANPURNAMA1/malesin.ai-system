import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';
import logger from '../../utils/logger';
import { readOrchestrationState } from './ai-orchestration';

/**
 * Belajar dari balasan admin manusia (mode persetujuan).
 * Setiap balasan agen/HP dipasangkan dengan pertanyaan pelanggan sebelumnya dan
 * disimpan sebagai SARAN. Hanya saran yang disetujui admin yang masuk ke Basis
 * pengetahuan agent sebagai Q&A, jadi salah ketik / info personal tidak ikut dipelajari.
 */

const TITLE_MAX = 190; // kolom title AiKnowledge = VARCHAR(191)
const TEXT_MAX = 5000;
const MIN_ANSWER = 15;
const TRIVIAL_MAX_LEN = 45;
/** Pesan pelanggan yang dianggap pertanyaan hanya yang masuk dalam jendela ini sebelum balasan. */
const QUESTION_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Balasan basa-basi yang tidak bernilai untuk dipelajari. */
const TRIVIAL_RE =
  /^(ok(e|ay)?|baik|siap|sip|iya|ya|y|noted|sama[- ]sama|terima ?kasih|makasih|thanks?|thx|mohon ditunggu|ditunggu|sebentar|tunggu|halo|hai|hi|pagi|siang|sore|malam|selamat (pagi|siang|sore|malam))\b[\s\w!.,🙏😊]*$/i;
/** Data pribadi / spesifik pelanggan: jangan dijadikan saran. */
const PERSONAL_RE =
  /(\b\d{8,}\b|[\w.+-]+@[\w-]+\.[\w.]+|\b(no(mor)?\.? ?(rek|rekening|resi|va|invoice|pesanan|order))\b|\b(resi|kode booking|kode pembayaran|otp)\b)/i;

const clean = (s: string) => s.replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim();
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export type SuggestionStatus = 'PENDING' | 'APPROVED' | 'DISMISSED';

class AiLearningService {
  /**
   * Dipanggil setiap ada pesan keluar dari manusia (dashboard / HP).
   * Tidak pernah melempar error ke pemanggil.
   */
  async captureHumanReply(conversationId: string, messageId?: string | null) {
    try {
      await this.capture(conversationId, messageId);
    } catch (err) {
      logger.warn(`Gagal membuat saran belajar dari balasan admin (conv ${conversationId})`, err);
    }
  }

  private async capture(conversationId: string, messageId?: string | null) {
    if (!messageId) return;
    const message = await prisma.message.findUnique({
      where: { id: messageId },
      select: { id: true, conversationId: true, direction: true, type: true, content: true, sentAt: true },
    });
    if (!message || message.direction !== 'OUTBOUND' || message.conversationId !== conversationId) return;
    if (message.type !== 'TEXT') return;

    const answer = clean(message.content || '');
    // Basa-basi hanya dicek untuk balasan pendek: "Halo kak, jadwal kelas ..." tetap dipelajari.
    const trivial = answer.length <= TRIVIAL_MAX_LEN && TRIVIAL_RE.test(answer);
    if (answer.length < MIN_ANSWER || trivial || PERSONAL_RE.test(answer)) return;

    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { companyId: true, metadata: true, channel: { select: { metadata: true } } },
    });
    if (!conversation) return;
    // Orkestrasi: saran masuk ke agent yang sedang menangani percakapan.
    const activeAgentId = readOrchestrationState(conversation.metadata)?.activeAgentId;
    const activeAgent = activeAgentId
      ? await prisma.aiAgent.findFirst({ where: { id: activeAgentId, companyId: conversation.companyId }, select: { id: true } })
      : null;
    const agentId = activeAgent?.id ?? (await this.resolveAgentId(conversation.companyId, conversation.channel?.metadata));
    if (!agentId) return;

    // Pesan pelanggan setelah balasan keluar sebelumnya = pertanyaan yang dijawab admin.
    const recent = await prisma.message.findMany({
      where: { conversationId, sentAt: { lte: message.sentAt }, id: { not: message.id } },
      orderBy: { sentAt: 'desc' },
      take: 15,
      select: { direction: true, type: true, content: true, sentAt: true },
    });
    const questionParts: string[] = [];
    let sawOutbound = false;
    for (const m of recent) {
      if (m.direction === 'OUTBOUND') {
        if (questionParts.length) break;
        // Admin sering memecah jawaban jadi beberapa bubble: lewati balasan
        // keluar beruntun sampai ketemu pesan pelanggan.
        sawOutbound = true;
        continue;
      }
      if (message.sentAt.getTime() - m.sentAt.getTime() > QUESTION_WINDOW_MS) break;
      const text = clean(m.content || '');
      if (text) questionParts.unshift(text);
      if (questionParts.length >= 3) break;
    }
    const question = clean(questionParts.join(' ')).slice(0, TEXT_MAX);
    if (question.length < 5 || PERSONAL_RE.test(question)) return;

    // Lanjutan jawaban dari bubble sebelumnya untuk pertanyaan yang sama: gabungkan.
    if (sawOutbound) {
      const pending = await prisma.aiLearningSuggestion.findFirst({
        where: { conversationId, aiAgentId: agentId, status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
      });
      if (pending && norm(pending.question) === norm(question)) {
        await prisma.aiLearningSuggestion.update({
          where: { id: pending.id },
          data: { answer: `${pending.answer}\n${answer}`.slice(0, TEXT_MAX) },
        });
        return;
      }
    }

    // Pertanyaan yang sama persis sudah menunggu persetujuan: jangan dobel.
    const duplicate = await prisma.aiLearningSuggestion.findFirst({
      where: { aiAgentId: agentId, status: 'PENDING', question },
      select: { id: true },
    });
    if (duplicate) return;

    await prisma.aiLearningSuggestion.create({
      data: { companyId: conversation.companyId, aiAgentId: agentId, conversationId, messageId: message.id, question, answer: answer.slice(0, TEXT_MAX) },
    });
  }

  /** Agent yang melayani kanal (sama dengan aturan auto-reply). */
  private async resolveAgentId(companyId: string, channelMetadata: unknown): Promise<string | null> {
    const meta = (channelMetadata && typeof channelMetadata === 'object' ? channelMetadata : {}) as Record<string, unknown>;
    if (meta.aiEnabled === false) return null;
    const configured = typeof meta.aiAgentId === 'string' && meta.aiAgentId.trim() ? meta.aiAgentId.trim() : null;
    const agent = configured
      ? await prisma.aiAgent.findFirst({ where: { id: configured, companyId }, select: { id: true } })
      : await prisma.aiAgent.findFirst({ where: { companyId, isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    return agent?.id ?? null;
  }

  async list(companyId: string, agentId: string, opts: { status?: string; limit?: number; offset?: number }) {
    await this.assertAgent(companyId, agentId);
    const status = (['PENDING', 'APPROVED', 'DISMISSED'].includes(opts.status ?? '') ? opts.status : 'PENDING') as SuggestionStatus;
    const take = Math.min(100, Math.max(1, opts.limit ?? 30));
    const skip = Math.max(0, opts.offset ?? 0);
    const where = { companyId, aiAgentId: agentId, status };
    const [items, total, pending] = await Promise.all([
      prisma.aiLearningSuggestion.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip }),
      prisma.aiLearningSuggestion.count({ where }),
      prisma.aiLearningSuggestion.count({ where: { companyId, aiAgentId: agentId, status: 'PENDING' } }),
    ]);

    const conversations = await prisma.conversation.findMany({
      where: { id: { in: [...new Set(items.map(i => i.conversationId))] } },
      select: { id: true, contact: { select: { name: true, phone: true } } },
    });
    const contactOf = new Map(conversations.map(c => [c.id, c.contact?.name || c.contact?.phone || null]));
    return {
      items: items.map(i => ({ ...i, contactName: contactOf.get(i.conversationId) ?? null })),
      total,
      pending,
    };
  }

  /** Setujui (boleh diedit dulu) -> simpan sebagai Q&A di Basis pengetahuan. */
  async approve(companyId: string, agentId: string, id: string, userId?: string, dto: { question?: string; answer?: string } = {}) {
    const suggestion = await this.find(companyId, agentId, id);
    if (suggestion.status === 'APPROVED') throw createError('Saran ini sudah disetujui', 400);

    const question = clean(dto.question ?? suggestion.question).replace(/\s+/g, ' ');
    const answer = (dto.answer ?? suggestion.answer).trim();
    if (!question) throw createError('Pertanyaan wajib diisi', 400);
    if (!answer) throw createError('Jawaban wajib diisi', 400);
    if (question.length > TEXT_MAX || answer.length > TEXT_MAX) {
      throw createError(`Teks terlalu panjang (maks ${TEXT_MAX} karakter)`, 400);
    }

    const knowledge = await prisma.aiKnowledge.create({
      data: { companyId, aiAgentId: agentId, title: question.slice(0, TITLE_MAX), content: `Pertanyaan: ${question}\nJawaban: ${answer}` },
      select: { id: true },
    });
    return prisma.aiLearningSuggestion.update({
      where: { id },
      data: { question, answer, status: 'APPROVED', knowledgeId: knowledge.id, reviewedById: userId ?? null, reviewedAt: new Date() },
    });
  }

  async dismiss(companyId: string, agentId: string, id: string, userId?: string) {
    const suggestion = await this.find(companyId, agentId, id);
    if (suggestion.status !== 'PENDING') throw createError('Hanya saran yang menunggu yang bisa diabaikan', 400);
    return prisma.aiLearningSuggestion.update({
      where: { id },
      data: { status: 'DISMISSED', reviewedById: userId ?? null, reviewedAt: new Date() },
    });
  }

  private async find(companyId: string, agentId: string, id: string) {
    const suggestion = await prisma.aiLearningSuggestion.findFirst({ where: { id, companyId, aiAgentId: agentId } });
    if (!suggestion) throw createError('Saran tidak ditemukan', 404);
    return suggestion;
  }

  private async assertAgent(companyId: string, agentId: string) {
    const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { id: true } });
    if (!agent) throw createError('AI Agent tidak ditemukan', 404);
  }
}

export const aiLearningService = new AiLearningService();
