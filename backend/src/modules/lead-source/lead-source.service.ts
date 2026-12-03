import { LeadSource } from '@prisma/client';
import prisma from '../../config/database';
import logger from '../../utils/logger';
import { createError } from '../../middlewares/error.middleware';

/**
 * Sumber lead berbasis kata kunci. Link wa.me berisi teks bawaan yang memuat
 * kata kunci (mis. "Halo kak, saya dari IG-PROMO"). Saat pesan masuk memuat
 * kata kunci itu, kontak ditandai berasal dari sumber tersebut (first-touch:
 * sumber pertama tidak ditimpa).
 */

export interface LeadSourceDto {
  name: string;
  keyword: string;
  message: string;
  phone?: string | null;
  color?: string;
  isActive?: boolean;
}

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; sources: Pick<LeadSource, 'id' | 'keyword'>[] }>();

function normalize(text: string): string {
  return ` ${(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

/** Sumber yang kata kuncinya muncul utuh di teks; kata kunci terpanjang menang. */
export function matchLeadSource<T extends { keyword: string }>(text: string, sources: T[]): T | null {
  const haystack = normalize(text);
  let best: T | null = null;
  for (const source of sources) {
    const needle = normalize(source.keyword);
    if (!needle.trim() || !haystack.includes(needle)) continue;
    if (!best || needle.length > normalize(best.keyword).length) best = source;
  }
  return best;
}

function cleanPhone(phone?: string | null): string | null {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return null;
  return digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
}

function validate(dto: Partial<LeadSourceDto>, partial = false) {
  if (!partial || dto.name !== undefined) {
    if (!dto.name?.trim()) throw createError('Nama sumber lead wajib diisi', 400);
  }
  if (!partial || dto.keyword !== undefined) {
    const keyword = dto.keyword?.trim() ?? '';
    if (normalize(keyword).trim().length < 3) throw createError('Kata kunci minimal 3 huruf/angka', 400);
  }
}

function assertMessageHasKeyword(message: string, keyword: string) {
  if (!normalize(message).includes(normalize(keyword))) {
    throw createError('Pesan link harus memuat kata kunci, supaya sumber lead bisa terbaca', 400);
  }
}

class LeadSourceService {
  async list(companyId: string) {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const sources = await prisma.leadSource.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { contacts: true } } },
    });
    return Promise.all(sources.map(async ({ _count, ...s }) => {
      const [last30Days, won] = await Promise.all([
        prisma.contact.count({ where: { leadSourceId: s.id, leadSourceAt: { gte: since } } }),
        prisma.deal.count({ where: { status: 'WON', contact: { leadSourceId: s.id } } }),
      ]);
      return { ...s, stats: { total: _count.contacts, last30Days, won } };
    }));
  }

  async create(companyId: string, dto: LeadSourceDto) {
    validate(dto);
    const keyword = dto.keyword.trim();
    const message = dto.message?.trim() || `Halo kak, saya mau tanya info lebih lanjut (${keyword})`;
    assertMessageHasKeyword(message, keyword);
    await this.assertUniqueKeyword(companyId, keyword);
    const source = await prisma.leadSource.create({
      data: {
        companyId,
        name: dto.name.trim(),
        keyword,
        message,
        phone: cleanPhone(dto.phone),
        color: dto.color || '#0e3f96',
        isActive: dto.isActive ?? true,
      },
    });
    cache.delete(companyId);
    return source;
  }

  async update(companyId: string, id: string, dto: Partial<LeadSourceDto>) {
    const current = await this.findOwned(companyId, id);
    validate(dto, true);
    const keyword = dto.keyword?.trim() ?? current.keyword;
    const message = dto.message?.trim() ?? current.message;
    assertMessageHasKeyword(message, keyword);
    if (keyword.toLowerCase() !== current.keyword.toLowerCase()) await this.assertUniqueKeyword(companyId, keyword, id);
    const source = await prisma.leadSource.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        keyword,
        message,
        ...(dto.phone !== undefined ? { phone: cleanPhone(dto.phone) } : {}),
        ...(dto.color ? { color: dto.color } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
    cache.delete(companyId);
    return source;
  }

  async delete(companyId: string, id: string) {
    await this.findOwned(companyId, id);
    // Kontak tidak dihapus; leadSourceId otomatis null (onDelete: SetNull).
    await prisma.leadSource.delete({ where: { id } });
    cache.delete(companyId);
  }

  /** Atur sumber lead kontak secara manual (null = hapus). */
  async setForContact(companyId: string, contactId: string, leadSourceId: string | null) {
    const contact = await prisma.contact.findFirst({ where: { id: contactId, companyId }, select: { id: true } });
    if (!contact) throw createError('Kontak tidak ditemukan', 404);
    if (leadSourceId) await this.findOwned(companyId, leadSourceId);
    return prisma.contact.update({
      where: { id: contactId },
      data: { leadSourceId, leadSourceAt: leadSourceId ? new Date() : null },
      select: { id: true, leadSourceId: true, leadSourceAt: true, leadSource: { select: { id: true, name: true, color: true } } },
    });
  }

  /**
   * Dipanggil untuk setiap pesan masuk. Hanya kontak yang belum punya sumber
   * lead yang diperiksa, jadi biayanya kecil setelah sumber terdeteksi.
   */
  async detect(input: { companyId: string; contactId: string; text?: string | null }) {
    const text = input.text?.trim();
    if (!text) return null;
    try {
      const sources = await this.activeSources(input.companyId);
      if (!sources.length) return null;
      const match = matchLeadSource(text, sources);
      if (!match) return null;
      const updated = await prisma.contact.updateMany({
        where: { id: input.contactId, companyId: input.companyId, leadSourceId: null },
        data: { leadSourceId: match.id, leadSourceAt: new Date() },
      });
      if (updated.count) logger.info('Sumber lead terdeteksi', { contactId: input.contactId, leadSourceId: match.id, keyword: match.keyword });
      return updated.count ? match : null;
    } catch (err) {
      logger.error('Deteksi sumber lead gagal', { contactId: input.contactId, error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  }

  /**
   * Baca ulang kontak lama yang belum punya sumber lead: periksa beberapa
   * pesan masuk pertamanya. Berguna setelah menambah kata kunci baru.
   */
  async rescan(companyId: string) {
    const sources = await prisma.leadSource.findMany({ where: { companyId, isActive: true }, select: { id: true, keyword: true } });
    if (!sources.length) return { scanned: 0, matched: 0 };
    let scanned = 0;
    let matched = 0;
    let cursor: string | undefined;
    const BATCH = 200;
    const MAX = 10_000;
    while (scanned < MAX) {
      const contacts = await prisma.contact.findMany({
        where: { companyId, leadSourceId: null },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (!contacts.length) break;
      cursor = contacts[contacts.length - 1].id;
      for (const contact of contacts) {
        scanned += 1;
        const messages = await prisma.message.findMany({
          where: { direction: 'INBOUND', conversation: { contactId: contact.id }, content: { not: null } },
          orderBy: { sentAt: 'asc' },
          take: 5,
          select: { content: true, sentAt: true },
        });
        for (const m of messages) {
          const hit = matchLeadSource(m.content || '', sources);
          if (!hit) continue;
          await prisma.contact.update({ where: { id: contact.id }, data: { leadSourceId: hit.id, leadSourceAt: m.sentAt } });
          matched += 1;
          break;
        }
      }
      if (contacts.length < BATCH) break;
    }
    logger.info('Pindai ulang sumber lead selesai', { companyId, scanned, matched });
    return { scanned, matched };
  }

  private async activeSources(companyId: string) {
    const cached = cache.get(companyId);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.sources;
    const sources = await prisma.leadSource.findMany({ where: { companyId, isActive: true }, select: { id: true, keyword: true } });
    cache.set(companyId, { at: Date.now(), sources });
    return sources;
  }

  private async findOwned(companyId: string, id: string) {
    const source = await prisma.leadSource.findFirst({ where: { id, companyId } });
    if (!source) throw createError('Sumber lead tidak ditemukan', 404);
    return source;
  }

  private async assertUniqueKeyword(companyId: string, keyword: string, exceptId?: string) {
    const all = await prisma.leadSource.findMany({ where: { companyId }, select: { id: true, keyword: true } });
    const clash = all.find(s => s.id !== exceptId && normalize(s.keyword) === normalize(keyword));
    if (clash) throw createError(`Kata kunci "${keyword}" sudah dipakai sumber lead lain`, 400);
  }
}

export const leadSourceService = new LeadSourceService();
