import prisma from '../../config/database';
import logger from '../../utils/logger';
import { getIO } from '../../sockets/socket.server';
import { contactService } from '../contact/contact.routes';
import { ConversationService } from '../conversation/conversation.service';
import { commentKey, sendPrivateReply, replyToComment } from './zernio.client';

/**
 * Komentar Instagram → DM otomatis.
 * Aturan disimpan di `channel.metadata.commentToDm` (kanal INSTAGRAM via Zernio):
 * kalau komentar cocok dengan kata kunci, Malesin mengirim DM (private reply)
 * dan opsional membalas komentar secara publik. DM tercatat di Inbox, dan
 * balasan pelanggan dilanjutkan oleh AI Agent seperti chat biasa.
 */

export type MatchMode = 'word' | 'contains' | 'exact';

export interface CommentRule {
  id: string;
  name: string;
  keywords: string[];
  matchMode: MatchMode;
  /** Kosong = semua post. Isi dengan media id atau link post Instagram. */
  posts: string[];
  dmMessage: string;
  publicReply: string;
  isActive: boolean;
}

export interface CommentToDmConfig {
  enabled: boolean;
  rules: CommentRule[];
}

const str = (v: unknown, max = 1000) => (typeof v === 'string' ? v.slice(0, max) : '');

export function normalizeCommentToDm(raw: unknown): CommentToDmConfig {
  const r = (raw ?? {}) as Partial<CommentToDmConfig>;
  const rules = Array.isArray(r.rules) ? r.rules : [];
  return {
    enabled: r.enabled !== false,
    rules: rules.slice(0, 50).map((x: any, i) => ({
      id: str(x?.id, 64) || `rule-${i + 1}`,
      name: str(x?.name, 80) || `Aturan ${i + 1}`,
      keywords: (Array.isArray(x?.keywords) ? x.keywords : [])
        .map((k: unknown) => str(k, 60).trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 30),
      matchMode: (['word', 'contains', 'exact'] as const).includes(x?.matchMode) ? x.matchMode : 'word',
      posts: (Array.isArray(x?.posts) ? x.posts : []).map((p: unknown) => str(p, 300).trim()).filter(Boolean).slice(0, 50),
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

function matchesPost(rule: CommentRule, platformPostId: string, permalink?: string): boolean {
  if (!rule.posts.length) return true;
  const code = permalink ? shortcode(permalink) : null;
  return rule.posts.some(p => p === platformPostId || (!!code && (shortcode(p) ?? p) === code));
}

const fill = (tpl: string, vars: Record<string, string>) =>
  tpl.replace(/\{(nama|name|username)\}/gi, (_, k: string) => vars[k.toLowerCase()] ?? '');

export interface ZernioComment {
  id?: string;
  platformPostId?: string;
  text?: string;
  author?: { id?: string; username?: string; name?: string; isOwnAccount?: boolean };
  isReply?: boolean;
}

const conversationService = new ConversationService();

export async function handleInstagramComment(
  channel: { id: string; companyId: string; metadata: unknown },
  accountId: string,
  comment: ZernioComment,
  post?: { permalink?: string },
) {
  const author = comment.author ?? {};
  if (author.isOwnAccount || !comment.id || !comment.platformPostId || !author.id) return;

  const cfg = normalizeCommentToDm((channel.metadata as any)?.commentToDm);
  if (!cfg.enabled) return;
  const rule = cfg.rules.find(
    r => r.isActive && r.dmMessage && matchesKeyword(comment.text ?? '', r.keywords, r.matchMode) && matchesPost(r, comment.platformPostId!, post?.permalink),
  );
  if (!rule) return;

  const key = commentKey(accountId, comment.platformPostId, comment.id);
  const vars = { nama: author.name || author.username || '', name: author.name || author.username || '', username: author.username ? `@${author.username}` : '' };
  const dm = fill(rule.dmMessage, vars).trim();

  let messageId: string | undefined;
  try {
    messageId = await sendPrivateReply(key, dm);
  } catch (err: any) {
    // 400 = jatah private reply komentar ini sudah terpakai / lewat 7 hari: jangan diulang.
    logger.warn(`Comment-to-DM gagal untuk komentar ${comment.id} (${err?.response?.status ?? 'network'}): ${JSON.stringify(err?.response?.data ?? err?.message)}`);
    return;
  }

  if (rule.publicReply) {
    await replyToComment(key, fill(rule.publicReply, vars).trim()).catch(err =>
      logger.warn(`Balasan publik komentar ${comment.id} gagal: ${JSON.stringify(err?.response?.data ?? err?.message)}`),
    );
  }

  await recordDm(channel, author, dm, messageId, { commentId: comment.id, ruleId: rule.id, commentText: comment.text ?? '' });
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
