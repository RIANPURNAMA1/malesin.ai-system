import { createError } from '../../middlewares/error.middleware';

/**
 * Opsi posting Instagram, disimpan di `posts.options`. Diterjemahkan ke
 * `platformOptions` Zernio saat dikirim (lihat zernio-publish.service).
 */
export type IgPostType = 'feed' | 'reel' | 'story';

export interface PostOptions {
  postType: IgPostType;
  /** Reel: tampilkan juga di grid/feed profil (default true). */
  shareToFeed: boolean;
  /** Cover Reel: URL gambar sendiri, atau potongan video pada milidetik tertentu. */
  coverUrl?: string;
  coverOffsetMs?: number;
  collaborators: string[];
  firstComment: string;
  commentsEnabled: boolean;
  isAiGenerated: boolean;
  /** Teks alternatif per media (urutan sama dengan mediaUrls). */
  altTexts: string[];
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function normalizePostOptions(raw: unknown): PostOptions {
  const r = (raw ?? {}) as Partial<PostOptions> & Record<string, unknown>;
  const cover = str(r.coverUrl, 1000);
  const offset = Number(r.coverOffsetMs);
  return {
    postType: r.postType === 'reel' || r.postType === 'story' ? r.postType : 'feed',
    shareToFeed: r.shareToFeed !== false,
    ...(cover ? { coverUrl: cover } : {}),
    ...(Number.isFinite(offset) && offset >= 0 ? { coverOffsetMs: Math.round(offset) } : {}),
    collaborators: (Array.isArray(r.collaborators) ? r.collaborators : [])
      .map((c: unknown) => str(c, 40).replace(/^@/, ''))
      .filter(c => /^[A-Za-z0-9._]{1,30}$/.test(c))
      .slice(0, 3),
    firstComment: str(r.firstComment, 2200),
    commentsEnabled: r.commentsEnabled !== false,
    isAiGenerated: r.isAiGenerated === true,
    altTexts: (Array.isArray(r.altTexts) ? r.altTexts : []).map((t: unknown) => str(t, 1000)).slice(0, 20),
  };
}

const VIDEO_EXT = /\.(mp4|mov|m4v)(\?|#|$)/i;

/** Validasi kombinasi jenis post & media sesuai aturan Instagram. */
export function validatePost(opts: PostOptions, mediaUrls: string[], caption?: string | null) {
  const videos = mediaUrls.filter(u => VIDEO_EXT.test(u)).length;
  if (!mediaUrls.length) throw createError('Instagram butuh minimal 1 gambar atau video', 400);
  if (mediaUrls.length > 20) throw createError('Carousel Instagram maksimal 20 media', 400);
  if ((caption ?? '').length > 2200) throw createError('Keterangan Instagram maksimal 2.200 karakter', 400);
  if (opts.postType === 'reel' && !(mediaUrls.length === 1 && videos === 1)) {
    throw createError('Reel harus tepat 1 video. Untuk foto, pakai "Buat Reel dari foto".', 400);
  }
  if (opts.postType === 'story' && mediaUrls.length !== 1) throw createError('Story hanya 1 gambar atau video per post', 400);
  if (opts.postType === 'story' && opts.firstComment) throw createError('Story tidak bisa punya komentar pertama', 400);
}

/** `platformOptions` Zernio untuk Instagram. Hanya field yang relevan dengan jenis post. */
export function toZernioPlatformOptions(opts: PostOptions, mediaUrls: string[]): Record<string, unknown> {
  const isReel = opts.postType === 'reel' || (opts.postType === 'feed' && mediaUrls.length === 1 && VIDEO_EXT.test(mediaUrls[0]));
  return {
    ...(opts.postType === 'story' ? { contentType: 'story' } : {}),
    ...(isReel ? {
      shareToFeed: opts.shareToFeed,
      ...(opts.coverUrl ? { thumbnailUrl: opts.coverUrl } : opts.coverOffsetMs !== undefined ? { thumbOffset: opts.coverOffsetMs } : {}),
    } : {}),
    ...(opts.collaborators.length && opts.postType !== 'story' ? { collaborators: opts.collaborators } : {}),
    ...(opts.firstComment && opts.postType !== 'story' ? { firstComment: opts.firstComment } : {}),
    commentsEnabled: opts.commentsEnabled,
    ...(opts.isAiGenerated ? { isAiGenerated: true } : {}),
  };
}
