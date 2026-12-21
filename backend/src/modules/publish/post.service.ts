import prisma from '../../config/database';
import { createError } from '../../middlewares/error.middleware';
import { InstagramPublishService } from './instagram-publish.service';
import { TikTokPublishService } from '../social-auth/tiktok-publish.service';
import { normalizePostOptions } from './post-options';
import { zernioAccountFor, submitToZernio, removeFromZernio } from './zernio-publish.service';

const igPublish = new InstagramPublishService();
const tiktokPublish = new TikTokPublishService();

export class PostService {
  async findAll(companyId: string, query: { platform?: string; status?: string; page?: number; limit?: number }) {
    const { platform, status, page = 1, limit = 20 } = query;
    const skip = (page - 1) * limit;
    const where: Record<string, unknown> = { companyId };
    if (platform) where.platform = platform;
    if (status) where.status = status;

    const [posts, total] = await Promise.all([
      prisma.post.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.post.count({ where }),
    ]);
    return { posts, total, page, limit };
  }

  async findById(companyId: string, id: string) {
    const post = await prisma.post.findFirst({ where: { id, companyId } });
    if (!post) throw createError('Post not found', 404);
    return post;
  }

  async create(companyId: string, data: {
    platform?: string; mediaUrls?: string[]; caption?: string;
    scheduledAt?: string; status?: string; channelId?: string; options?: unknown;
  }) {
    const platform = (data.platform as any) || 'INSTAGRAM';
    const zernioAccount = platform === 'INSTAGRAM' ? await zernioAccountFor(companyId, data.channelId) : null;
    if (data.scheduledAt && Number.isNaN(new Date(data.scheduledAt).getTime())) throw createError('Tanggal jadwal tidak valid', 400);

    const post = await prisma.post.create({
      data: {
        companyId,
        platform,
        caption: data.caption,
        mediaUrls: data.mediaUrls || [],
        scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : null,
        status: data.scheduledAt ? 'SCHEDULED' : (data.status as any) || 'DRAFT',
        channelId: data.channelId || null,
        ...(data.options !== undefined ? { options: normalizePostOptions(data.options) as unknown as object } : {}),
      },
    });
    // Kanal Instagram via Zernio: jadwal disimpan di Zernio. Gagal → catatan lokal dibatalkan.
    if (zernioAccount && post.status === 'SCHEDULED') {
      try {
        return await submitToZernio(post, zernioAccount);
      } catch (err) {
        await prisma.post.delete({ where: { id: post.id } }).catch(() => undefined);
        throw err;
      }
    }
    return post;
  }

  async update(companyId: string, id: string, data: {
    platform?: string; mediaUrls?: string[]; caption?: string;
    scheduledAt?: string; status?: string; channelId?: string; options?: unknown;
  }) {
    const current = await this.findById(companyId, id);
    if (current.zernioPostId && current.status === 'PUBLISHED') throw createError('Post yang sudah terbit tidak bisa diubah', 400);
    // Post Zernio: batalkan versi lama di Zernio, lalu kirim ulang dengan isi/jadwal baru.
    if (current.zernioPostId) {
      await removeFromZernio(current);
      const updated = await prisma.post.update({
        where: { id },
        data: {
          ...(data.caption !== undefined && { caption: data.caption }),
          ...(data.mediaUrls && { mediaUrls: data.mediaUrls }),
          ...(data.options !== undefined && { options: normalizePostOptions(data.options) as unknown as object }),
          ...(data.scheduledAt !== undefined && { scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : null }),
          zernioPostId: null,
          errorMessage: null,
          status: (data.scheduledAt ?? current.scheduledAt) ? 'SCHEDULED' : 'DRAFT',
        },
      });
      const account = await zernioAccountFor(companyId, updated.channelId);
      return account && updated.status === 'SCHEDULED' ? submitToZernio(updated, account) : updated;
    }
    return prisma.post.update({
      where: { id },
      data: {
        ...(data.platform && { platform: data.platform as any }),
        ...(data.caption !== undefined && { caption: data.caption }),
        ...(data.mediaUrls && { mediaUrls: data.mediaUrls }),
        ...(data.options !== undefined && { options: normalizePostOptions(data.options) as unknown as object }),
        ...(data.scheduledAt !== undefined && { scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : null }),
        // Status mengikuti jadwal: ada jadwal → SCHEDULED, jadwal dihapus → DRAFT (kecuali status diminta eksplisit).
        ...(data.status
          ? { status: data.status as any }
          : data.scheduledAt !== undefined && current.status !== 'PUBLISHING'
            ? { status: data.scheduledAt ? 'SCHEDULED' : 'DRAFT' }
            : {}),
        ...(data.channelId !== undefined && { channelId: data.channelId }),
      },
    });
  }

  async delete(companyId: string, id: string) {
    const post = await this.findById(companyId, id);
    await removeFromZernio(post);
    await prisma.post.delete({ where: { id } });
  }

  async publishNow(companyId: string, id: string) {
    const post = await this.findById(companyId, id);

    if (post.platform === 'TIKTOK') {
      return tiktokPublish.publishPost(companyId, id);
    }

    const zernioAccount = await zernioAccountFor(companyId, post.channelId);
    if (zernioAccount) {
      if (post.zernioPostId) await removeFromZernio(post);
      const updated = await submitToZernio({ ...post, zernioPostId: null }, zernioAccount, { publishNow: true });
      return { id: updated.zernioPostId ?? updated.id, permalink: updated.permalink ?? '' };
    }

    return igPublish.publishPost(companyId, id);
  }
}
