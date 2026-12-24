import prisma from '../../config/database';
import logger from '../../utils/logger';
import { getIO } from '../../sockets/socket.server';
import { contactService } from '../contact/contact.routes';
import { ConversationService } from '../conversation/conversation.service';
import { reserveReplyTurn } from '../ai-agent/ai-reply-queue';
import { CommentAiResult, writeCommentReply } from './comment-ai';
import { commentKey, sendPrivateReply, replyToComment } from './zernio.client';

/**
 * Balasan komentar Instagram otomatis (kanal INSTAGRAM via Zernio).
 * Disimpan di `channel.metadata.commentToDm`:
 * 1. Aturan kata kunci dicek dari atas; yang pertama cocok dipakai (teks tetap atau ditulis AI).
 * 2. Kalau tidak ada yang cocok dan `ai.enabled`, AI Agent yang membalas.
 * Balasan bisa lewat DM (private reply) dan/atau komentar publik. DM tercatat di
 * Inbox dan dilanjutkan AI Agent seperti chat biasa.
 */

export type MatchMode = 'word' | 'contains' | 'exact';
export type SendTo = 'both' | 'dm' | 'comment';

export interface CommentRule {
  id: string;
  name: string;
  keywords: string[];
  matchMode: MatchMode;
  /** Kosong = semua post. Isi dengan media id atau link post Instagram. */
  posts: string[];
  sendTo: SendTo;
  /** 'ai': isi utama (DM, atau komentar bila sendTo = comment) ditulis AI; teksnya jadi cadangan. */
  replyMode: 'text' | 'ai';
  aiInstruction: string;
  dmMessage: string;
  publicReply: string;
  isActive: boolean;
}

export interface CommentAiConfig {
  enabled: boolean;
  /** null = mengikuti AI Agent kanal. */
  agentId: string | null;
  sendTo: 'comment' | 'dm';
  instruction: string;
  posts: string[];
  skipReplies: boolean;
  maxPerHour: number;
}

export interface CommentToDmConfig {
  enabled: boolean;
  rules: CommentRule[];
  ai: CommentAiConfig;
}

const str = (v: unknown, max = 1000) => (typeof v === 'string' ? v.slice(0, max) : '');

const postList = (v: unknown) => (Array.isArray(v) ? v : []).map(p => str(p, 300).trim()).filter(Boolean).slice(0, 50);

export function normalizeCommentToDm(raw: unknown): CommentToDmConfig {
  const r = (raw ?? {}) as Partial<CommentToDmConfig>;
  const rules = Array.isArray(r.rules) ? r.rules : [];
  const ai = (r.ai ?? {}) as Partial<CommentAiConfig>;
  return {
    enabled: r.enabled !== false,
    ai: {
      enabled: ai.enabled === true,
      agentId: str(ai.agentId, 64).trim() || null,
      sendTo: ai.sendTo === 'dm' ? 'dm' : 'comment',
      instruction: str(ai.instruction, 2000).trim(),
      posts: postList(ai.posts),
      skipReplies: ai.skipReplies !== false,
      maxPerHour: Math.min(500, Math.max(1, Math.round(Number(ai.maxPerHour)) || 30)),
    },
    rules: rules.slice(0, 50).map((x: any, i) => ({
      id: str(x?.id, 64) || `rule-${i + 1}`,
      name: str(x?.name, 80) || `Aturan ${i + 1}`,
      keywords: (Array.isArray(x?.keywords) ? x.keywords : [])
        .map((k: unknown) => str(k, 60).trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 30),
      matchMode: (['word', 'contains', 'exact'] as const).includes(x?.matchMode) ? x.matchMode : 'word',
      posts: postList(x?.posts),
      // Aturan lama belum punya pilihan ini: DM, plus komentar bila teksnya diisi.
      sendTo: (['both', 'dm', 'comment'] as const).includes(x?.sendTo) ? x.sendTo : str(x?.publicReply).trim() ? 'both' : 'dm',
      replyMode: x?.replyMode === 'ai' ? 'ai' : 'text',
      aiInstruction: str(x?.aiInstruction, 2000).trim(),
      dmMessage: str(x?.dmMessage, 1000).trim(),
      publicReply: str(x?.publicReply, 300).trim(),
      isActive: x?.isActive !== false,
    })),
  };
}

const norm = (t: string) => t.toLowerCase().normalize('NFKC').trim();

export function matchesKeyword(text: string, keywords: string[], mode: MatchMode): boolean {
  const t = norm(text);
  if (!t || !keywords.length) return false;
  if (mode === 'exact') return keywords.some(k => t === k);
  if (mode === 'contains') return keywords.some(k => t.includes(k));
  // Per kata: "mau" cocok di "mau kak", tapi tidak di "maumere".
  const words = t.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return keywords.some(k => (k.includes(' ') ? ` ${words.join(' ')} `.includes(` ${k} `) : words.includes(k)));
}

/** Post cocok kalau daftar kosong, atau media id / link / shortcode-nya tercantum. */
const shortcode = (v: string) => v.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([^/?#]+)/i)?.[1] ?? null;

function matchesPost(posts: string[], platformPostId: string, permalink?: string): boolean {
  if (!posts.length) return true;
  const code = permalink ? shortcode(permalink) : null;
  return posts.some(p => p === platformPostId || (!!code && (shortcode(p) ?? p) === code));
}

const fill = (tpl: string, vars: Record<string, string>) =>
  tpl.replace(/\{(nama|name|username)\}/gi, (_, k: string) => vars[k.toLowerCase()] ?? '');

export interface ZernioComment {
  id?: string;
  /** Id post di Zernio; null bila post tidak dibuat lewat Malesin. */
  postId?: string | null;
  platformPostId?: string;
  text?: string;
  author?: { id?: string; username?: string; name?: string; isOwnAccount?: boolean };
  isReply?: boolean;
}

const conversationService = new ConversationService();

/** Komentar yang isinya hanya emoji, tag teman, atau hashtag. */
export const isTrivialComment = (text: string) => !/[\p{L}\p{N}]/u.test(text.replace(/[@#][\p{L}\p{N}._]+/gu, ''));

type Channel = { id: string; companyId: string; metadata: unknown };

interface Plan {
  by: 'rule' | 'ai';
  ruleId?: string;
  ruleName?: string;
  dm: string;
  publicReply: string;
  /** Terisi kalau tidak ada yang dikirim. */
  stop?: Exclude<CommentAiResult, { kind: 'reply' }>;
}

/** Tentukan balasan untuk satu komentar tanpa mengirim apa pun. null = tidak ada yang menangani. */
async function planReply(p: {
  channel: Channel;
  cfg: CommentToDmConfig;
  comment: ZernioComment;
  permalink?: string;
  caption?: () => Promise<string | null>;
  preview?: boolean;
  /** Dipanggil sebelum memakai AI; string = alasan AI tidak boleh dipakai. */
  beforeAi?: () => Promise<string | null>;
}): Promise<Plan | null> {
  const { channel, cfg, comment } = p;
  const text = comment.text ?? '';
  const author = comment.author ?? {};
  const vars = { nama: author.name || author.username || '', name: author.name || author.username || '', username: author.username ? `@${author.username}` : '' };
  const askAi = async (target: 'comment' | 'dm', instruction: string): Promise<CommentAiResult> => {
    const blocked = await p.beforeAi?.();
    if (blocked) return { kind: 'skip', reason: blocked };
    return writeCommentReply({ channel, agentId: cfg.ai.agentId, target, instruction, text, caption: await p.caption?.(), preview: p.preview });
  };

  const rule = cfg.rules.find(r =>
    r.isActive && (r.replyMode === 'ai' || (r.sendTo === 'comment' ? r.publicReply : r.dmMessage))
    && matchesKeyword(text, r.keywords, r.matchMode) && matchesPost(r.posts, comment.platformPostId ?? '', p.permalink));
  if (rule) {
    const plan: Plan = {
      by: 'rule', ruleId: rule.id, ruleName: rule.name,
      dm: rule.sendTo === 'comment' ? '' : fill(rule.dmMessage, vars).trim(),
      publicReply: rule.sendTo === 'dm' ? '' : fill(rule.publicReply, vars).trim(),
    };
    if (rule.replyMode === 'ai') {
      const main = rule.sendTo === 'comment' ? 'publicReply' : 'dm';
      const res = await askAi(rule.sendTo === 'comment' ? 'comment' : 'dm', rule.aiInstruction)
        .catch((err): CommentAiResult => ({ kind: 'skip', reason: `AI gagal: ${err instanceof Error ? err.message.slice(0, 200) : 'tidak diketahui'}` }));
      if (res.kind === 'reply') plan[main] = res.text;
      // Teks cadangan dipakai bila AI tidak menjawab; keluhan selalu diserahkan ke admin.
      else if (res.kind === 'admin' || !plan[main]) plan.stop = res;
    }
    return plan;
  }

  const { ai } = cfg;
  if (!ai.enabled || (ai.skipReplies && comment.isReply) || isTrivialComment(text) || !matchesPost(ai.posts, comment.platformPostId ?? '', p.permalink)) return null;
  const res = await askAi(ai.sendTo, ai.instruction);
  if (res.kind !== 'reply') return { by: 'ai', dm: '', publicReply: '', stop: res };
  return { by: 'ai', dm: ai.sendTo === 'dm' ? res.text : '', publicReply: ai.sendTo === 'comment' ? res.text : '' };
}

/** Panggilan AI per kanal dalam satu jam terakhir (di memori; cukup sebagai pengaman biaya). */
const aiCalls = new Map<string, number[]>();
function takeAiQuota(channelId: string, max: number, now = Date.now()): boolean {
  const recent = (aiCalls.get(channelId) ?? []).filter(t => now - t < 3_600_000);
  const ok = recent.length < max;
  if (ok) recent.push(now);
  aiCalls.set(channelId, recent);
  return ok;
}

/** Jeda antar balasan AI supaya komentar yang ramai tidak dibalas serentak. */
const AI_GAP_SECONDS = 5;

async function postCaption(companyId: string, comment: ZernioComment, permalink?: string): Promise<string | null> {
  const code = permalink ? shortcode(permalink) : null;
  const or = [
    ...(comment.postId ? [{ zernioPostId: comment.postId }] : []),
    ...(comment.platformPostId ? [{ igMediaId: comment.platformPostId }] : []),
    ...(code ? [{ permalink: { contains: `/${code}` } }] : []),
  ];
  if (!or.length) return null;
  return (await prisma.post.findFirst({ where: { companyId, OR: or }, select: { caption: true } }))?.caption ?? null;
}

export async function handleInstagramComment(
  channel: Channel,
  accountId: string,
  comment: ZernioComment,
  post?: { permalink?: string },
) {
  const author = comment.author ?? {};
  if (author.isOwnAccount || !comment.id || !comment.platformPostId || !author.id) return;
  const own = (channel.metadata as { username?: string | null } | null)?.username?.replace(/^@/, '').toLowerCase();
  if (own && author.username?.replace(/^@/, '').toLowerCase() === own) return;

  const cfg = normalizeCommentToDm((channel.metadata as any)?.commentToDm);
  if (!cfg.enabled) return;

  const log = (status: CommentLogStatus, plan: Pick<Plan, 'by' | 'ruleName'>, extra: { reply?: string; reason?: string; via?: SendTo }) =>
    logComment(channel, comment, post?.permalink, status, plan, extra);

  let plan: Plan | null;
  try {
    plan = await planReply({
      channel, cfg, comment, permalink: post?.permalink,
      caption: () => postCaption(channel.companyId, comment, post?.permalink),
      beforeAi: async () => {
        // Kiriman ulang webhook setelah restart: jangan bayar AI dua kali.
        if (await alreadyLogged(channel.id, comment.id!)) return 'Komentar sudah diproses';
        const contact = await prisma.contact.findFirst({ where: { companyId: channel.companyId, phone: author.id }, select: { metadata: true } });
        if ((contact?.metadata as { aiDisabled?: boolean } | null)?.aiDisabled) return 'Kontak dikecualikan dari AI';
        if (!takeAiQuota(channel.id, cfg.ai.maxPerHour)) return 'Batas balasan AI per jam tercapai';
        const wait = reserveReplyTurn(`comment:${channel.id}`, AI_GAP_SECONDS);
        if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
        return null;
      },
    });
  } catch (err) {
    logger.warn(`Balasan AI komentar ${comment.id} gagal`, err);
    await log('failed', { by: 'ai' }, { reason: err instanceof Error ? err.message.slice(0, 200) : 'AI gagal' });
    return;
  }
  if (!plan) return;
  if (plan.stop) {
    if (plan.stop.reason !== 'Komentar sudah diproses') await log(plan.stop.kind === 'admin' ? 'needs_admin' : 'skipped', plan, { reason: plan.stop.reason });
    return;
  }

  const key = commentKey(accountId, comment.platformPostId, comment.id);
  const errText = (err: any) => JSON.stringify(err?.response?.data ?? err?.message ?? 'gagal').slice(0, 300);

  let messageId: string | undefined;
  if (plan.dm) {
    try {
      messageId = await sendPrivateReply(key, plan.dm);
    } catch (err: any) {
      // 400 = jatah private reply komentar ini sudah terpakai / lewat 7 hari: jangan diulang.
      logger.warn(`Comment-to-DM gagal untuk komentar ${comment.id} (${err?.response?.status ?? 'network'}): ${errText(err)}`);
      await log('failed', plan, { reply: plan.dm, reason: `DM gagal: ${errText(err)}` });
      return;
    }
  }

  let publicError = '';
  if (plan.publicReply) {
    await replyToComment(key, plan.publicReply).catch(err => {
      publicError = `Balasan komentar gagal: ${errText(err)}`;
      logger.warn(`Balasan publik komentar ${comment.id} gagal: ${errText(err)}`);
    });
  }

  const via: SendTo = plan.dm ? (plan.publicReply && !publicError ? 'both' : 'dm') : 'comment';
  await log(publicError && !plan.dm ? 'failed' : 'sent', plan, { reply: plan.dm || plan.publicReply, via, reason: publicError || undefined });
  if (plan.dm) await recordDm(channel, author, plan.dm, messageId, { commentId: comment.id, ruleId: plan.ruleId ?? 'ai', commentText: comment.text ?? '' });
}

// --- Riwayat: disimpan di audit_logs supaya admin bisa memantau balasan & komentar yang perlu ditangani ---

export type CommentLogStatus = 'sent' | 'skipped' | 'needs_admin' | 'failed';
const LOG_ENTITY = 'ig_comment';

const alreadyLogged = async (channelId: string, commentId: string) =>
  !!(await prisma.auditLog.findFirst({ where: { entity: LOG_ENTITY, entityId: channelId, newData: { path: '$.commentId', equals: commentId } }, select: { id: true } }));

async function logComment(
  channel: Channel, comment: ZernioComment, permalink: string | undefined, status: CommentLogStatus,
  plan: Pick<Plan, 'by' | 'ruleName'>, extra: { reply?: string; reason?: string; via?: SendTo },
) {
  await prisma.auditLog.create({
    data: {
      companyId: channel.companyId, action: 'COMMENT_REPLY', entity: LOG_ENTITY, entityId: channel.id,
      newData: {
        commentId: comment.id ?? '', username: comment.author?.username ?? comment.author?.name ?? '', text: (comment.text ?? '').slice(0, 500),
        permalink: permalink ?? '', status, by: plan.by, ruleName: plan.ruleName ?? '', reply: extra.reply ?? '', reason: extra.reason ?? '', via: extra.via ?? '',
      },
    },
  }).catch(err => logger.warn('Gagal mencatat riwayat komentar', err));
}

export async function commentHistory(companyId: string, channelId: string) {
  const rows = await prisma.auditLog.findMany({
    where: { companyId, entity: LOG_ENTITY, entityId: channelId },
    orderBy: { createdAt: 'desc' }, take: 50,
    select: { id: true, createdAt: true, newData: true },
  });
  return rows.map(r => ({ ...(r.newData as Record<string, string>), id: r.id, at: r.createdAt }));
}

/** Coba pengaturan (termasuk yang belum disimpan) dengan contoh komentar; tidak ada yang dikirim ke Instagram. */
export async function testCommentReply(channel: Channel, rawConfig: unknown, text: string, postUrl?: string) {
  const plan = await planReply({
    channel, cfg: normalizeCommentToDm(rawConfig), preview: true, permalink: postUrl,
    comment: { text, author: { name: 'Budi', username: 'budi' } },
    caption: () => postCaption(channel.companyId, {}, postUrl),
  });
  if (!plan) return { result: 'none' as const };
  return {
    result: plan.stop ? (plan.stop.kind === 'admin' ? 'needs_admin' as const : 'skipped' as const) : 'reply' as const,
    by: plan.by, ruleName: plan.ruleName ?? null, reason: plan.stop?.reason ?? null,
    dm: plan.stop ? '' : plan.dm, publicReply: plan.stop ? '' : plan.publicReply,
  };
}

/** Catat DM otomatis di Inbox supaya percakapan lanjutannya terlihat & bisa dibalas AI. */
async function recordDm(
  channel: { id: string; companyId: string },
  author: NonNullable<ZernioComment['author']>,
  dm: string,
  messageId: string | undefined,
  meta: { commentId: string; ruleId: string; commentText: string },
) {
  try {
    const contact = await contactService.upsertByPhone(channel.companyId, author.id!, {
      name: author.username ? `@${author.username}` : author.name || author.id,
      sourceChannel: 'INSTAGRAM',
    });
    const conversation = await conversationService.findOrCreateByContact(channel.companyId, channel.id, contact.id);
    const message = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        type: 'TEXT',
        content: dm,
        wamid: messageId,
        status: 'SENT',
        metadata: { source: 'SYSTEM', via: 'comment_to_dm', ...meta },
      },
      include: { sender: { select: { id: true, name: true, avatar: true } } },
    });
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { lastMessage: dm, lastMessageAt: new Date() },
    });
    getIO().to(`company:${channel.companyId}`).emit('message:new', { conversationId: conversation.id, message });
  } catch (err) {
    logger.warn('Gagal mencatat DM komentar di inbox', err);
  }
}
