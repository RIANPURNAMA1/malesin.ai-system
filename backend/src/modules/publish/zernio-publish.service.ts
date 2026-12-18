import { Post } from '@prisma/client';
import prisma from '../../config/database';
import logger from '../../utils/logger';
import { createError } from '../../middlewares/error.middleware';
import { normalizePostOptions, validatePost, toZernioPlatformOptions } from './post-options';
import { zernioMeta, createPost, getPost, deletePost, ZernioMediaItem, ZernioPost } from '../channel/zernio.client';

/**
 * Posting/jadwal Instagram lewat Zernio. Zernio yang menyimpan jadwal dan
 * mempublikasikan tepat waktu, jadi tidak bergantung pada Redis/server Malesin.
 * Status diselaraskan ke tabel `posts` lewat polling (lihat syncZernioPosts).
 */

const VIDEO_EXT = /\.(mp4|mov|m4v)(\?|#|$)/i;

export function toMediaItems(urls: string[], altTexts: string[] = []): ZernioMediaItem[] {
  return urls.map((url, i) => ({ type: VIDEO_EXT.test(url) ? 'video' : 'image', url, ...(altTexts[i] ? { altText: altTexts[i] } : {}) }));
}

/** accountId Zernio dari kanal Instagram milik company; null kalau kanal bukan via Zernio. */
export async function zernioAccountFor(companyId: string, channelId?: string | null): Promise<string | null> {
  if (!channelId) return null;
  const channel = await prisma.channel.findFirst({ where: { id: channelId, companyId, type: 'INSTAGRAM' }, select: { metadata: true } });
  return zernioMeta(channel?.metadata)?.zernioAccountId ?? null;
}

function extractUrl(post: ZernioPost): string | undefined {
  return post.platforms?.map(p => p.platformPostUrl).find(Boolean) ?? undefined;
}

function extractError(post: ZernioPost): string | undefined {
  return post.platforms?.map(p => p.errorMessage).find(Boolean) ?? undefined;
}

function apiError(err: any): string {
  const d = err?.response?.data;
  return d?.message || d?.error?.message || d?.error || err?.message || 'Gagal menghubungi Zernio';
}

/** Kirim post ke Zernio (jadwal atau langsung) lalu simpan id & status di Malesin. */
export async function submitToZernio(post: Post, accountId: string, opts: { publishNow?: boolean } = {}): Promise<Post> {
  const urls = Array.isArray(post.mediaUrls) ? (post.mediaUrls as string[]) : [];
  const igOptions = normalizePostOptions(post.options);
  validatePost(igOptions, urls, post.caption);
  if (!opts.publishNow && !post.scheduledAt) throw createError('Tentukan tanggal & jam jadwal', 400);

  let zp: ZernioPost;
  try {
    zp = await createPost(accountId, {
      content: post.caption ?? '',
      media: toMediaItems(urls, igOptions.altTexts),
      platformOptions: toZernioPlatformOptions(igOptions, urls),
      ...(opts.publishNow ? { publishNow: true } : { scheduledFor: post.scheduledAt!.toISOString() }),
      // Satu kunci per (post, versi): edit membuat versi baru, retry request yang sama tidak menggandakan.
      idempotencyKey: `malesin-post-${post.id}-${post.updatedAt.getTime()}`,
    });
  } catch (err: any) {
    const status = err?.response?.status;
    const msg = apiError(err);
    logger.warn(`Zernio createPost gagal (${status ?? 'network'}): ${msg}`);
    throw createError(
      status === 409 ? `Konten yang sama sudah diposting/dijadwalkan ke akun ini dalam 24 jam terakhir. ${msg}` : `Gagal menjadwalkan di Zernio: ${msg}`,
      status && status >= 400 && status < 500 ? 400 : 502,
    );
  }

  const failed = zp.status === 'failed';
  const published = zp.status === 'published' || zp.status === 'partial';
  return prisma.post.update({
    where: { id: post.id },
    data: {
      zernioPostId: zp.id,
      errorMessage: failed ? extractError(zp) ?? 'Gagal dipublikasikan' : null,
      status: failed ? 'FAILED' : published ? 'PUBLISHED' : opts.publishNow ? 'PUBLISHING' : 'SCHEDULED',
      ...(published ? { publishedAt: new Date(), permalink: extractUrl(zp) ?? post.permalink } : {}),
    },
  });
}

/** Batalkan/hapus post di Zernio. Post yang sudah published di Instagram tidak ikut terhapus di Instagram. */
export async function removeFromZernio(post: Pick<Post, 'zernioPostId' | 'status'>): Promise<void> {
  if (!post.zernioPostId || post.status === 'PUBLISHED') return;
  try {
    await deletePost(post.zernioPostId);
  } catch (err: any) {
    // 400 invalid_resource_state: sudah terlanjur terbit di Zernio; cukup hapus catatan lokal.
    if (err?.response?.status === 400) return;
    throw createError(`Gagal membatalkan jadwal di Zernio: ${apiError(err)}`, 502);
  }
}

/** Selaraskan status post Zernio yang belum final (dipanggil berkala). */
export async function syncZernioPosts(): Promise<number> {
  const pending = await prisma.post.findMany({
    where: {
      zernioPostId: { not: null },
      status: { in: ['SCHEDULED', 'PUBLISHING'] },
      // Post terjadwal baru dicek setelah waktunya tiba; posting langsung (tanpa jadwal) langsung dicek.
      OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date(Date.now() + 60_000) } }],
    },
    take: 50,
    orderBy: { scheduledAt: 'asc' },
  });
  let changed = 0;
  for (const post of pending) {
    try {
      const zp = await getPost(post.zernioPostId!);
      if (zp.status === 'published' || zp.status === 'partial') {
        await prisma.post.update({
          where: { id: post.id },
          data: { status: 'PUBLISHED', publishedAt: new Date(), permalink: extractUrl(zp) ?? post.permalink, errorMessage: null },
        });
        changed++;
      } else if (zp.status === 'failed') {
        await prisma.post.update({ where: { id: post.id }, data: { status: 'FAILED', errorMessage: extractError(zp) ?? 'Gagal dipublikasikan' } });
        changed++;
      } else if (zp.status === 'cancelled') {
        await prisma.post.update({ where: { id: post.id }, data: { status: 'DRAFT', errorMessage: 'Dibatalkan di Zernio (akun terputus?)' } });
        changed++;
      } else if (zp.status === 'publishing' && post.status !== 'PUBLISHING') {
        await prisma.post.update({ where: { id: post.id }, data: { status: 'PUBLISHING' } });
      }
    } catch (err: any) {
      logger.warn(`Sync post Zernio ${post.zernioPostId} gagal: ${apiError(err)}`);
    }
  }
  return changed;
}

let timer: NodeJS.Timeout | null = null;

/** Mulai polling status (tiap 60 detik). Tidak butuh Redis. */
export function startZernioPostSync() {
  if (timer || !process.env.ZERNIO_API_KEY) return;
  timer = setInterval(() => { void syncZernioPosts().catch(err => logger.warn('Zernio post sync error', err)); }, 60_000);
  timer.unref?.();
  logger.info('Zernio post sync started (every 60s)');
}
