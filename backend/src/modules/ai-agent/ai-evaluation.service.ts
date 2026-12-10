import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';
import { MAIN_DOC_TITLE } from './ai-agent.service';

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

export type ReviewVerdict = 'correct' | 'wrong' | 'ignored';
export type WrongReason = 'wrong-info' | 'outdated' | 'incomplete' | 'off-topic' | 'tone' | 'other';
const WRONG_REASONS: WrongReason[] = ['wrong-info', 'outdated', 'incomplete', 'off-topic', 'tone', 'other'];

export interface ReviewDto {
  /** correct = jawaban sudah benar, wrong = keliru, ignored = abaikan (default, perilaku lama). */
  verdict?: ReviewVerdict;
  reason?: WrongReason;
  note?: string;
  /** Pertanyaan yang akan jadi judul Q&A (default: pertanyaan pelanggan). */
  question?: string;
  /** Jawaban yang benar. Bila diisi (dan verdict wrong), disimpan sebagai knowledge Q&A. */
  correctAnswer?: string;
  /**
   * qa (default) = disimpan sebagai Q&A untuk pertanyaan ini.
   * instruction = disimpan sebagai aturan di dokumen instruksi utama (bagian "Koreksi dari evaluasi").
   */
  target?: CorrectionTarget;
}

export type CorrectionTarget = 'qa' | 'instruction';
const CORRECTION_HEADING = '## Koreksi dari evaluasi';
const MAX_DOC_CHARS = 60_000;

/** Sisipkan / ganti satu baris aturan di bagian "Koreksi dari evaluasi" dokumen instruksi. */
export function upsertInstructionLine(doc: string, line: string, previousLine?: string | null): string {
  const lines = doc.split('\n');
  // Koreksi yang diubah: ganti baris lamanya persis (bukan sekadar substring).
  const previousAt = previousLine ? lines.indexOf(previousLine) : -1;
  if (previousAt !== -1) {
    lines[previousAt] = line;
    return lines.join('\n');
  }
  const headingAt = lines.indexOf(CORRECTION_HEADING);
  if (headingAt === -1) return [doc.trimEnd(), `${CORRECTION_HEADING}\n${line}`].filter(Boolean).join('\n\n');
  // Sisipkan setelah baris terakhir yang berisi di bagian ini (sebelum judul berikutnya).
  let end = lines.findIndex((l, i) => i > headingAt && /^#{1,3} /.test(l));
  if (end === -1) end = lines.length;
  let insertAt = end;
  while (insertAt - 1 > headingAt && !lines[insertAt - 1].trim()) insertAt--;
  lines.splice(insertAt, 0, line);
  return lines.join('\n');
}

export function removeInstructionLine(doc: string, line: string): string {
  return doc.split('\n').filter(l => l !== line).join('\n');
}

interface StoredReview {
  at: string;
  by: string | null;
  verdict: ReviewVerdict;
  reason?: WrongReason | null;
  note?: string | null;
  correctAnswer?: string | null;
  knowledgeId?: string | null;
  target?: CorrectionTarget | null;
  /** Baris yang ditulis ke dokumen instruksi (untuk diganti saat koreksi diubah). */
  instructionLine?: string | null;
}

const TITLE_MAX = 190; // kolom title = VARCHAR(191)
const ANSWER_MAX = 5000;
const NOTE_MAX = 1000;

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

type CollectedReply = Awaited<ReturnType<AiEvaluationService['collect']>>['replies'][number];

function toItem(r: CollectedReply, contactName: string | null) {
  return {
    messageId: r.id,
    conversationId: r.conversationId,
    contactName,
    sentAt: r.sentAt.toISOString(),
    question: r.meta.q ?? null,
    answer: r.answer,
    customerReply: r.next?.content ?? null,
    knowledge: r.meta.kbTitles ?? [],
    version: r.meta.v ?? null,
    flags: r.flags,
    review: r.review
      ? {
          verdict: r.review.verdict ?? 'ignored',
          reason: r.review.reason ?? null,
          note: r.review.note ?? null,
          correctAnswer: r.review.correctAnswer ?? null,
          knowledgeId: r.review.knowledgeId ?? null,
          target: r.review.target ?? (r.review.knowledgeId ? 'qa' : null),
          at: r.review.at,
        }
      : null,
  };
}

class AiEvaluationService {
  async overview(companyId: string, agentId: string, days: number) {
    await this.assertAgent(companyId, agentId);
    const range = Math.min(90, Math.max(1, Math.round(days) || 30));

    const { since, messages, conversationIds, inboundByConv, replies } = await this.collect(companyId, agentId, range);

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
    const contactName = await this.contactNames(flagged.map(f => f.conversationId));

    // Penilaian manual admin (benar / keliru / sudah dikoreksi).
    const verdicts = { correct: 0, wrong: 0, corrected: 0 };
    for (const r of replies) {
      if (r.review?.verdict === 'correct') verdicts.correct += 1;
      else if (r.review?.verdict === 'wrong') {
        verdicts.wrong += 1;
        if (r.review.knowledgeId) verdicts.corrected += 1;
      }
    }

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
        humanAccuracy: verdicts.correct + verdicts.wrong ? pct(verdicts.correct, verdicts.correct + verdicts.wrong) : null,
      },
      reviews: verdicts,
      flagCounts,
      daily: [...daily.values()],
      versionStats: [...byVersion.values()].sort((a, b) => b.version - a.version),
      flagged: flagged.map(r => toItem(r, contactName.get(r.conversationId) ?? null)),
    };
  }

  /** Ambil balasan AI + pesan pelanggan sesudahnya untuk satu agent dalam rentang hari. */
  async collect(companyId: string, agentId: string, range: number) {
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
        const metadata = (m.metadata ?? {}) as { ai?: AiMeta; aiReview?: StoredReview };
        if (!metadata.ai) return null;
        const next = nextInbound(m.conversationId, m.sentAt);
        return {
          id: m.id,
          conversationId: m.conversationId,
          sentAt: m.sentAt,
          answer: m.content ?? '',
          meta: metadata.ai,
          review: metadata.aiReview ?? null,
          reviewed: Boolean(metadata.aiReview),
          next,
          flags: flagsFor(metadata.ai, m.content ?? '', next?.content),
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    return { since, messages, conversationIds, inboundByConv, replies };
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

  /**
   * Daftar balasan AI untuk ditinjau manual. filter:
   * flagged (default: ada tanda masalah & belum dinilai), all, pending (belum dinilai),
   * correct (dinilai benar), wrong (dinilai keliru), corrected (keliru & sudah masuk knowledge).
   */
  async replies(companyId: string, agentId: string, opts: { days?: number; filter?: string; search?: string; limit?: number }) {
    await this.assertAgent(companyId, agentId);
    const range = Math.min(90, Math.max(1, Math.round(opts.days ?? 30) || 30));
    const limit = Math.min(100, Math.max(1, Math.round(opts.limit ?? 30) || 30));
    const filter = opts.filter ?? 'flagged';
    const search = (opts.search ?? '').trim().toLowerCase();
    const { replies } = await this.collect(companyId, agentId, range);

    const matches = (r: CollectedReply) => {
      switch (filter) {
        case 'all': return true;
        case 'wrong': return r.review?.verdict === 'wrong';
        case 'corrected': return r.review?.verdict === 'wrong' && Boolean(r.review.knowledgeId);
        case 'correct': return r.review?.verdict === 'correct';
        case 'pending': return !r.reviewed;
        default: return !r.reviewed && r.flags.length > 0;
      }
    };
    const found = replies
      .filter(matches)
      .filter(r => !search || `${r.meta.q ?? ''} ${r.answer}`.toLowerCase().includes(search))
      .reverse();
    const page = found.slice(0, limit);
    const names = await this.contactNames(page.map(r => r.conversationId));
    return { total: found.length, items: page.map(r => toItem(r, names.get(r.conversationId) ?? null)) };
  }

  /**
   * Nilai satu jawaban AI. Bila dinilai keliru dan admin mengisi jawaban yang benar,
   * jawaban itu disimpan sebagai entri Q&A di Basis pengetahuan agent sehingga AI
   * langsung memakainya di percakapan berikutnya. Menilai ulang pesan yang sama
   * memperbarui entri Q&A tadi (tidak membuat duplikat).
   */
  async review(companyId: string, agentId: string, messageId: string, userId?: string, dto: ReviewDto = {}) {
    await this.assertAgent(companyId, agentId);
    const message = await prisma.message.findFirst({
      where: { id: messageId, conversation: { companyId }, metadata: { path: '$.aiAgentId', equals: agentId } },
      select: { id: true, metadata: true },
    });
    if (!message) throw createError('Pesan AI tidak ditemukan', 404);

    const verdict: ReviewVerdict = dto.verdict ?? 'ignored';
    if (!['correct', 'wrong', 'ignored'].includes(verdict)) throw createError('Penilaian tidak valid', 400);

    const meta = (message.metadata as Record<string, unknown> | null) ?? {};
    const previous = meta.aiReview as StoredReview | undefined;
    const aiMeta = (meta.ai ?? {}) as AiMeta;

    const note = dto.note?.trim().slice(0, NOTE_MAX) || null;
    const reason = verdict === 'wrong' && dto.reason && WRONG_REASONS.includes(dto.reason) ? dto.reason : null;
    const correctAnswer = verdict === 'wrong' ? dto.correctAnswer?.trim() || null : null;
    if (correctAnswer && correctAnswer.length > ANSWER_MAX) {
      throw createError(`Jawaban terlalu panjang (maks ${ANSWER_MAX} karakter)`, 400);
    }

    const target: CorrectionTarget = dto.target === 'instruction' ? 'instruction' : 'qa';
    const prevTarget: CorrectionTarget | null = previous?.target ?? (previous?.knowledgeId ? 'qa' : null);
    let knowledgeId: string | null = verdict === 'wrong' ? previous?.knowledgeId ?? null : null;
    let instructionLine: string | null = verdict === 'wrong' ? previous?.instructionLine ?? null : null;

    // Ganti tujuan (Q&A <-> aturan) atau batal keliru: bersihkan koreksi lama supaya tidak bertentangan.
    const dropOld = verdict !== 'wrong' || Boolean(correctAnswer && prevTarget && prevTarget !== target);
    if (dropOld && prevTarget === 'qa' && previous?.knowledgeId) {
      await prisma.aiKnowledge.deleteMany({ where: { id: previous.knowledgeId, aiAgentId: agentId, companyId } });
      knowledgeId = null;
    }
    if (dropOld && prevTarget === 'instruction' && previous?.instructionLine) {
      const doc = await this.mainDoc(companyId, agentId);
      if (doc) {
        await prisma.aiKnowledge.update({ where: { id: doc.id }, data: { content: removeInstructionLine(doc.content, previous.instructionLine) } });
      }
      knowledgeId = null;
      instructionLine = null;
    }

    if (correctAnswer && target === 'instruction') {
      const line = `- ${correctAnswer.replace(/\s*\n\s*/g, ' ')}`;
      const doc = await this.mainDoc(companyId, agentId);
      const content = upsertInstructionLine(doc?.content ?? '', line, prevTarget === 'instruction' ? previous?.instructionLine : null);
      if (content.length > MAX_DOC_CHARS) {
        throw createError('Dokumen instruksi sudah terlalu panjang. Rapikan dulu di Basis pengetahuan.', 400);
      }
      if (doc) {
        await prisma.aiKnowledge.update({ where: { id: doc.id }, data: { content } });
        knowledgeId = doc.id;
      } else {
        const created = await prisma.aiKnowledge.create({
          data: { companyId, aiAgentId: agentId, title: MAIN_DOC_TITLE, content },
          select: { id: true },
        });
        knowledgeId = created.id;
      }
      instructionLine = line;
    } else if (correctAnswer) {
      const question = (dto.question?.trim() || aiMeta.q?.trim() || '').replace(/\s+/g, ' ');
      if (!question) throw createError('Pertanyaan wajib diisi supaya jawaban bisa dicari AI', 400);
      const title = question.slice(0, TITLE_MAX);
      const content = `Pertanyaan: ${question}\nJawaban: ${correctAnswer}`;
      const existing = knowledgeId && prevTarget !== 'instruction'
        ? await prisma.aiKnowledge.findFirst({ where: { id: knowledgeId, aiAgentId: agentId, companyId }, select: { id: true } })
        : null;
      if (existing) {
        await prisma.aiKnowledge.update({ where: { id: existing.id }, data: { title, content } });
      } else {
        const created = await prisma.aiKnowledge.create({ data: { companyId, aiAgentId: agentId, title, content }, select: { id: true } });
        knowledgeId = created.id;
      }
      instructionLine = null;
    }

    const aiReview: StoredReview = {
      at: new Date().toISOString(), by: userId ?? null, verdict, reason, note, correctAnswer, knowledgeId,
      target: correctAnswer ? target : null, instructionLine,
    };
    await prisma.message.update({ where: { id: messageId }, data: { metadata: { ...meta, aiReview } as any } });
    return { messageId, verdict, knowledgeId, target: aiReview.target };
  }

  /**
   * Satu balasan AI untuk dinilai langsung dari jendela chat. Balasan AI bisa dipecah
   * jadi beberapa bubble; data evaluasi (metadata.ai) hanya ada di bubble teks pertama,
   * jadi bubble lanjutan diarahkan ke bubble pertama itu dan isinya digabung.
   */
  async reply(companyId: string, agentId: string, messageId: string) {
    await this.assertAgent(companyId, agentId);
    const select = { id: true, conversationId: true, direction: true, type: true, content: true, sentAt: true, metadata: true } as const;
    const clicked = await prisma.message.findFirst({
      where: { id: messageId, conversation: { companyId }, metadata: { path: '$.aiAgentId', equals: agentId } },
      select,
    });
    if (!clicked) throw createError('Pesan AI tidak ditemukan', 404);
    const metaOf = (m: { metadata: unknown }) => (m.metadata ?? {}) as { ai?: AiMeta; aiReview?: StoredReview; aiAgentId?: string };

    let head = metaOf(clicked).ai ? clicked : null;
    if (!head) {
      const before = await prisma.message.findMany({
        where: { conversationId: clicked.conversationId, sentAt: { lte: clicked.sentAt }, id: { not: clicked.id } },
        select, orderBy: { sentAt: 'desc' }, take: 10,
      });
      for (const m of before) {
        if (metaOf(m).aiAgentId !== agentId) break; // pesan pelanggan/admin = balasan AI lain
        if (metaOf(m).ai) { head = m; break; }
      }
    }
    if (!head) throw createError('Balasan ini tidak punya data evaluasi (pesan AI lama atau pesan sistem), jadi belum bisa dinilai.', 400);

    const after = await prisma.message.findMany({
      where: { conversationId: head.conversationId, sentAt: { gte: head.sentAt }, id: { not: head.id } },
      select, orderBy: { sentAt: 'asc' }, take: 12,
    });
    const parts = [head.content ?? ''];
    let next: { content: string } | null = null;
    for (const m of after) {
      if (m.direction === 'INBOUND') {
        if (m.sentAt.getTime() - head.sentAt.getTime() <= DAY_MS) next = { content: m.content ?? '' };
        break;
      }
      // Bubble lanjutan: AI yang sama, tanpa metadata.ai sendiri.
      if (metaOf(m).aiAgentId !== agentId || metaOf(m).ai) break;
      if (m.type === 'TEXT' && m.content?.trim()) parts.push(m.content);
    }
    const answer = parts.filter(Boolean).join('\n\n');
    const meta = metaOf(head);
    const names = await this.contactNames([head.conversationId]);
    return toItem({
      id: head.id,
      conversationId: head.conversationId,
      sentAt: head.sentAt,
      answer,
      meta: meta.ai!,
      review: meta.aiReview ?? null,
      reviewed: Boolean(meta.aiReview),
      next: next as CollectedReply['next'],
      flags: flagsFor(meta.ai!, answer, next?.content),
    }, names.get(head.conversationId) ?? null);
  }

  /** Potongan percakapan di sekitar satu balasan AI, untuk dinilai dengan konteks. */
  async context(companyId: string, agentId: string, messageId: string) {
    await this.assertAgent(companyId, agentId);
    const select = { id: true, conversationId: true, direction: true, content: true, sentAt: true, metadata: true } as const;
    const message = await prisma.message.findFirst({
      where: { id: messageId, conversation: { companyId }, metadata: { path: '$.aiAgentId', equals: agentId } },
      select,
    });
    if (!message) throw createError('Pesan AI tidak ditemukan', 404);
    const [before, after] = await Promise.all([
      prisma.message.findMany({
        where: { conversationId: message.conversationId, sentAt: { lt: message.sentAt } },
        select, orderBy: { sentAt: 'desc' }, take: 10,
      }),
      prisma.message.findMany({
        where: { conversationId: message.conversationId, sentAt: { gt: message.sentAt } },
        select, orderBy: { sentAt: 'asc' }, take: 4,
      }),
    ]);
    const shape = (m: typeof message) => ({
      id: m.id,
      direction: m.direction,
      content: m.content ?? '',
      sentAt: m.sentAt.toISOString(),
      fromAi: Boolean((m.metadata as { aiAgentId?: string } | null)?.aiAgentId),
      isTarget: m.id === messageId,
    });
    return { messages: [...before.reverse(), message, ...after].map(shape) };
  }

  private async mainDoc(companyId: string, agentId: string) {
    return prisma.aiKnowledge.findFirst({
      where: { companyId, aiAgentId: agentId, title: MAIN_DOC_TITLE },
      select: { id: true, content: true },
    });
  }

  private async contactNames(conversationIds: string[]) {
    const ids = [...new Set(conversationIds)];
    if (!ids.length) return new Map<string, string | null>();
    const convs = await prisma.conversation.findMany({
      where: { id: { in: ids } },
      select: { id: true, contact: { select: { name: true } } },
    });
    return new Map(convs.map(c => [c.id, c.contact.name] as [string, string | null]));
  }

  private async assertAgent(companyId: string, agentId: string) {
    const agent = await prisma.aiAgent.findFirst({ where: { id: agentId, companyId }, select: { id: true } });
    if (!agent) throw createError('AI Agent tidak ditemukan', 404);
  }
}

export const aiEvaluationService = new AiEvaluationService();
