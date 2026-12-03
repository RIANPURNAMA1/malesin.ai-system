import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';

/**
 * Evaluasi kualitas jawaban AI per agent. Sumber data: pesan keluar AI
 * (metadata.ai ditulis auto-reply) + pesan pelanggan sesudahnya. Semua skor
 * adalah heuristik ringan (tanpa panggilan LLM tambahan) dan diberi label
 * "estimasi" di UI.
 */

export type ReplyFlag = 'fallback' | 'no-knowledge' | 'repeated' | 'escalated' | 'negative';

interface AiMeta {
  v?: number;
  q?: string;
  kb?: number;
  kbTitles?: string[];
  tpl?: boolean;
  rep?: boolean;
  rule?: boolean;
  esc?: string;
}

/** AI menjawab "tidak tahu" / melempar ke admin tanpa eskalasi resmi. */
export const FALLBACK_RE =
  /(perlu dikonfirmasi|konfirmasi (ke|dengan|kepada) admin|belum tersedia di info|belum tersedia|tidak tersedia di info|saya (belum|tidak) (tahu|punya informasi|memiliki informasi)|(tidak|belum) bisa (menjawab|memastikan))/i;
/** Pertanyaan yang seharusnya dijawab dari Basis pengetahuan. */
export const INFO_QUESTION_RE =
  /(\?|harga|biaya|berapa|kapan|jadwal|syarat|lokasi|alamat|di ?mana|bagaimana|gimana|cara|daftar|rincian|info|fasilitas|program)/i;
export const POSITIVE_RE =
  /\b(terima ?kasih|makasih|makasi|mksh|thanks?|thx|mantap|siap|sip|alhamdulillah|jelas kak|membantu|oke kak|ok kak|baik kak)\b/i;
export const NEGATIVE_RE =
  /\b(kecewa|lama banget|lambat|ga ?jelas|gak ?jelas|nggak ?jelas|tidak jelas|bingung|ga nyambung|gak nyambung|tidak nyambung|bodoh|robot|kok gitu|tidak membantu|ga membantu|gak membantu|komplain|marah|parah|jelek|penipu|nipu)\b/i;

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_MESSAGES = 20_000;

function dayKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(date);
}

const pct = (part: number, total: number) => (total ? Math.round((part / total) * 100) : null);

/** Tanda masalah untuk satu balasan AI. Diekspor supaya bisa diuji tanpa database. */
export function flagsFor(meta: AiMeta, answer: string, nextCustomerText?: string | null): ReplyFlag[] {
  const flags: ReplyFlag[] = [];
  if (FALLBACK_RE.test(answer)) flags.push('fallback');
  if (!meta.tpl && !meta.rule && !meta.esc && (meta.kb ?? 0) === 0 && INFO_QUESTION_RE.test(meta.q ?? '')) flags.push('no-knowledge');
  if (meta.rep) flags.push('repeated');
  if (meta.esc) flags.push('escalated');
  if (nextCustomerText && NEGATIVE_RE.test(nextCustomerText)) flags.push('negative');
  return flags;
}

/** Flag yang menurunkan skor relevansi (eskalasi dianggap tindakan wajar). */
const QUALITY_FLAGS: ReplyFlag[] = ['fallback', 'no-knowledge', 'repeated', 'negative'];

class AiEvaluationService {
  async overview(companyId: string, agentId: string, days: number) {
    await this.assertAgent(companyId, agentId);
    const range = Math.min(90, Math.max(1, Math.round(days) || 30));
    const since = new Date(Date.now() - range * DAY_MS);

    const messages = await prisma.message.findMany({
      where: {
        direction: 'OUTBOUND',
        sentAt: { gte: since },
        conversation: { companyId },
        metadata: { path: '$.aiAgentId', equals: agentId },
      },
      select: { id: true, conversationId: true, content: true, sentAt: true, metadata: true },
      orderBy: { sentAt: 'asc' },
      take: MAX_MESSAGES,
    });

    const conversationIds = [...new Set(messages.map(m => m.conversationId))];

    // Pesan pelanggan di percakapan yang sama (untuk respons & sentimen).
    const inboundByConv = new Map<string, { content: string; sentAt: Date }[]>();
    for (let i = 0; i < conversationIds.length; i += 500) {
      const rows = await prisma.message.findMany({
        where: { conversationId: { in: conversationIds.slice(i, i + 500) }, direction: 'INBOUND', sentAt: { gte: since } },
        select: { conversationId: true, content: true, sentAt: true },
        orderBy: { sentAt: 'asc' },
      });
      for (const r of rows) {
        const list = inboundByConv.get(r.conversationId) ?? [];
        list.push({ content: r.content ?? '', sentAt: r.sentAt });
        inboundByConv.set(r.conversationId, list);
      }
    }
    const nextInbound = (conversationId: string, after: Date) =>
      inboundByConv.get(conversationId)?.find(m => m.sentAt > after && m.sentAt.getTime() - after.getTime() <= DAY_MS) ?? null;

    const replies = messages
      .map(m => {
        const metadata = (m.metadata ?? {}) as { ai?: AiMeta; aiReview?: unknown };
        if (!metadata.ai) return null;
        const next = nextInbound(m.conversationId, m.sentAt);
        return {
          id: m.id,
          conversationId: m.conversationId,
          sentAt: m.sentAt,
          answer: m.content ?? '',
          meta: metadata.ai,
          reviewed: Boolean(metadata.aiReview),
          next,
          flags: flagsFor(metadata.ai, m.content ?? '', next?.content),
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    const quality = (r: (typeof replies)[number]) => r.flags.some(f => QUALITY_FLAGS.includes(f));
    const infoReplies = replies.filter(r => INFO_QUESTION_RE.test(r.meta.q ?? '') && !r.meta.esc && !r.meta.rule);
    const escalatedConvs = new Set(replies.filter(r => r.meta.esc).map(r => r.conversationId));

    // Sentimen pelanggan setelah AI pertama kali membalas di percakapan itu.
    const firstAiAt = new Map<string, Date>();
    for (const m of messages) if (!firstAiAt.has(m.conversationId)) firstAiAt.set(m.conversationId, m.sentAt);
    let positive = 0;
    let negative = 0;
    for (const [convId, list] of inboundByConv) {
      const start = firstAiAt.get(convId);
      for (const m of list) {
        if (!start || m.sentAt <= start) continue;
        if (NEGATIVE_RE.test(m.content)) negative += 1;
        else if (POSITIVE_RE.test(m.content)) positive += 1;
      }
    }

    const flagCounts: Record<ReplyFlag, number> = { fallback: 0, 'no-knowledge': 0, repeated: 0, escalated: 0, negative: 0 };
    for (const r of replies) for (const f of r.flags) flagCounts[f] += 1;

    // Tren harian.
    const daily = new Map<string, { date: string; aiMessages: number; replies: number; flagged: number }>();
    for (let t = since.getTime(); t <= Date.now(); t += DAY_MS) {
      const key = dayKey(new Date(t));
      daily.set(key, { date: key, aiMessages: 0, replies: 0, flagged: 0 });
    }
    for (const m of messages) {
      const d = daily.get(dayKey(m.sentAt));
      if (d) d.aiMessages += 1;
    }
    for (const r of replies) {
      const d = daily.get(dayKey(r.sentAt));
      if (!d) continue;
      d.replies += 1;
      if (quality(r)) d.flagged += 1;
    }

    // Statistik per versi agent.
    const byVersion = new Map<number, { version: number; replies: number; flagged: number; knowledge: number }>();
    for (const r of replies) {
      if (typeof r.meta.v !== 'number') continue;
      const s = byVersion.get(r.meta.v) ?? { version: r.meta.v, replies: 0, flagged: 0, knowledge: 0 };
      s.replies += 1;
      if (quality(r)) s.flagged += 1;
      if ((r.meta.kb ?? 0) > 0 || r.meta.tpl) s.knowledge += 1;
      byVersion.set(r.meta.v, s);
    }

    // Jawaban yang perlu ditinjau (terbaru dulu).
    const flagged = replies.filter(r => !r.reviewed && r.flags.length).reverse().slice(0, 50);
    const convs = await prisma.conversation.findMany({
      where: { id: { in: [...new Set(flagged.map(f => f.conversationId))] } },
      select: { id: true, contact: { select: { name: true } } },
    });
    const contactName = new Map(convs.map(c => [c.id, c.contact.name]));

    return {
      range: { days: range, since: since.toISOString() },
      totals: {
        aiMessages: messages.length,
        replies: replies.length,
        conversations: conversationIds.length,
        truncated: messages.length >= MAX_MESSAGES,
      },
      scores: {
        relevance: pct(replies.filter(r => !quality(r)).length, replies.length),
        knowledgeUsage: pct(infoReplies.filter(r => (r.meta.kb ?? 0) > 0 || r.meta.tpl).length, infoReplies.length),
        escalationRate: pct(escalatedConvs.size, new Set(replies.map(r => r.conversationId)).size),
        responseRate: pct(replies.filter(r => r.next).length, replies.length),
        satisfaction: positive + negative ? pct(positive, positive + negative) : null,
        sentiment: { positive, negative },
      },
      flagCounts,
      daily: [...daily.values()],
      versionStats: [...byVersion.values()].sort((a, b) => b.version - a.version),
      flagged: flagged.map(r => ({
        messageId: r.id,
        conversationId: r.conversationId,
        contactName: contactName.get(r.conversationId) ?? null,
        sentAt: r.sentAt.toISOString(),
        question: r.meta.q ?? null,
        answer: r.answer,
        customerReply: r.next?.content ?? null,
        knowledge: r.meta.kbTitles ?? [],
        version: r.meta.v ?? null,
        flags: r.flags,
      })),
    };
  }

  async versions(companyId: string, agentId: string) {
    await this.assertAgent(companyId, agentId);
    const versions = await prisma.aiAgentVersion.findMany({
      where: { agentId },
      orderBy: { version: 'desc' },
      take: 50,
    });
    const userIds = [...new Set(versions.map(v => v.createdById).filter((id): id is string => Boolean(id)))];
    const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } });
    const names = new Map(users.map(u => [u.id, u.name]));
    return versions.map(v => ({
      id: v.id,
      version: v.version,
      snapshot: v.snapshot,
      changedFields: v.changedFields,
      createdBy: v.createdById ? names.get(v.createdById) ?? null : null,
      createdAt: v.createdAt,
    }));
  }

  /** Tandai jawaban sudah ditinjau supaya hilang dari daftar "perlu ditinjau". */
  async review(companyId: string, agentId: string, messageId: string, userId?: string) {
    await this.assertAgent(companyId, agentId);
    const message = await prisma.message.findFirst({
      where: { id: messageId, conversation: { companyId }, metadata: { path: '$.aiAgentId', equals: agentId } },
      select: { id: true, metadata: true },
    });
    if (!message) throw createError('Pesan AI tidak ditemukan', 404);
    const metadata = { ...((message.metadata as Record<string, unknown> | null) ?? {}), aiReview: { at: new Date().toISOString(), by: userId ?? null } };
    await prisma.message.update({ where: { id: messageId }, data: { metadata: metadata as any } });
    return { messageId };
  }

  private async assertAgent(companyId: string, agentId: string) {
    const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { id: true } });
    if (!agent) throw createError('AI Agent tidak ditemukan', 404);
  }
}

export const aiEvaluationService = new AiEvaluationService();
