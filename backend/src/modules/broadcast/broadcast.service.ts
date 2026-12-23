import prisma from '../../config/database';
import { Prisma } from '@prisma/client';
import { createError } from '../../middlewares/error.middleware';
import {
  BroadcastSettings, Eligibility, classifyContact, consentOf, normalizeSettings,
  normalizePhone, isValidPhone, validateContent, withConsent,
} from './broadcast.policy';
import { MAX_NUMBERS, parseNumberList } from './broadcast.numbers';
import * as zernio from '../channel/zernio.client';
import { BroadcastTemplate, TemplateSelection, parseTemplate, renderTemplate, NewTemplate, buildTemplate } from './broadcast.template';

export interface AudienceFilter {
  /** Hanya kontak yang pernah chat di kanal pengirim (disarankan untuk WA Unofficial). */
  channelContactsOnly?: boolean;
  labelIds?: string[];
  sourceChannel?: string;
  /** Hanya kontak dengan percakapan aktif dalam N hari terakhir. */
  activeWithinDays?: number;
  /** Sumber persetujuan & kategori yang dicatat saat impor / opt-in. */
  consentSource?: string;
  consentCategory?: string;
  /** Diisi = kirim hanya ke daftar "nomor,nama" ini; filter kontak lain diabaikan. */
  numbers?: string;
  /** Pembuat campaign menyatakan nomor di daftar sudah memberi izin. */
  consented?: boolean;
}

export interface CreateBroadcastDto {
  name: string;
  channelId: string;
  message: string;
  mediaUrl?: string | null;
  /** Diisi = kirim sebagai template resmi (boleh di luar jendela 24 jam). */
  template?: TemplateSelection | null;
  audience?: AudienceFilter;
  settings?: Partial<BroadcastSettings>;
  /** ISO; kosong = kirim sekarang. */
  scheduledAt?: string | null;
  /** true = simpan sebagai draft (belum dijadwalkan). */
  draft?: boolean;
}

export type ConsentAction = 'opt_in' | 'opt_out' | 'blacklist' | 'unblacklist' | 'reset';

const BROADCAST_CHANNELS = ['WHATSAPP', 'WHATSAPP_UNOFFICIAL'] as const;
const DAY = 24 * 3_600_000;

class BroadcastService {
  list(companyId: string) {
    return prisma.broadcast.findMany({
      where: { companyId },
      include: { channel: { select: { id: true, name: true, type: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async get(companyId: string, id: string) {
    const broadcast = await prisma.broadcast.findFirst({
      where: { id, companyId },
      include: {
        channel: { select: { id: true, name: true, type: true } },
        recipients: { orderBy: [{ sentAt: 'desc' }, { name: 'asc' }], take: 1000 },
      },
    });
    if (!broadcast) throw createError('Campaign tidak ditemukan', 404);
    return broadcast;
  }

  private async assertChannel(companyId: string, channelId: string) {
    const channel = await prisma.channel.findFirst({ where: { id: channelId, companyId } });
    if (!channel) throw createError('Kanal tidak ditemukan', 404);
    if (!(BROADCAST_CHANNELS as readonly string[]).includes(channel.type)) {
      throw createError('Broadcast hanya untuk kanal WhatsApp', 400);
    }
    return channel;
  }

  private async officialAccount(companyId: string, channelId: string): Promise<string> {
    const channel = await this.assertChannel(companyId, channelId);
    const accountId = channel.type === 'WHATSAPP' ? zernio.zernioMeta(channel.metadata)?.zernioAccountId : undefined;
    if (!accountId) throw createError('Template hanya tersedia untuk kanal WhatsApp resmi', 400);
    return accountId;
  }

  private async officialTemplates(companyId: string, channelId: string): Promise<BroadcastTemplate[]> {
    const accountId = await this.officialAccount(companyId, channelId);
    const raw = await zernio.listTemplates(accountId).catch(err => {
      throw createError(`Gagal mengambil template: ${err?.response?.data?.error ?? err.message}`, 502);
    });
    return raw.map(parseTemplate).filter((t): t is BroadcastTemplate => t !== null);
  }

  templates(companyId: string, channelId: string) {
    return this.officialTemplates(companyId, channelId);
  }

  async createTemplate(companyId: string, channelId: string, dto: NewTemplate) {
    const accountId = await this.officialAccount(companyId, channelId);
    const built = buildTemplate(dto);
    if (built.error !== undefined) throw createError(built.error, 400);
    return zernio.createTemplate(accountId, built.payload).catch(err => {
      throw createError(`Template ditolak: ${err?.response?.data?.error ?? err.message}`, 502);
    });
  }

  private async filteredContacts(companyId: string, channelId: string, audience: AudienceFilter) {
    const convFilter: Prisma.ConversationWhereInput = {
      ...(audience.channelContactsOnly ? { channelId } : {}),
      ...(audience.labelIds?.length ? { labels: { some: { labelId: { in: audience.labelIds } } } } : {}),
      ...(audience.activeWithinDays ? { lastMessageAt: { gte: new Date(Date.now() - audience.activeWithinDays * DAY) } } : {}),
    };
    const contacts = await prisma.contact.findMany({
      where: {
        companyId,
        phone: { not: null },
        ...(audience.sourceChannel ? { sourceChannel: audience.sourceChannel } : {}),
        ...(Object.keys(convFilter).length ? { conversations: { some: convFilter } } : {}),
      },
      select: { id: true, name: true, phone: true, metadata: true },
      orderBy: { name: 'asc' },
      take: 20000,
    });
    const { consentSource, consentCategory } = audience;
    if (!consentSource && !consentCategory) return contacts;
    return contacts.filter(c => {
      const consent = consentOf(c.metadata);
      return (!consentSource || consent.source === consentSource) && (!consentCategory || consent.category === consentCategory);
    });
  }

  /** Pilihan filter audiens: sumber & kategori izin yang pernah dicatat, berikut jumlah kontaknya. */
  async consentSegments(companyId: string) {
    const rows = await prisma.contact.findMany({ where: { companyId, phone: { not: null } }, select: { metadata: true } });
    const sources: Record<string, number> = {};
    const categories: Record<string, number> = {};
    for (const r of rows) {
      const { source, category } = consentOf(r.metadata);
      if (source) sources[source] = (sources[source] ?? 0) + 1;
      if (category) categories[category] = (categories[category] ?? 0) + 1;
    }
    return { sources, categories };
  }

  /**
   * Kontak untuk daftar nomor. Nomor yang belum ada diberi id sementara `new:` dan baru
   * disimpan saat campaign dibuat. Opt-out / blacklist yang tercatat tidak ditimpa.
   */
  private async listContacts(companyId: string, entries: Map<string, string>, consented: boolean) {
    const existing = await prisma.contact.findMany({
      where: { companyId, phone: { in: [...entries.keys()] } },
      select: { id: true, name: true, phone: true, metadata: true },
    });
    const byPhone = new Map(existing.map(c => [c.phone!, c]));
    return [...entries].map(([phone, name]) => {
      const c = byPhone.get(phone) ?? { id: `new:${phone}`, name, phone, metadata: {} as Prisma.JsonValue };
      const status = consentOf(c.metadata).status;
      if (!consented || (status && status !== 'UNKNOWN')) return c;
      const metadata = withConsent(c.metadata, {
        status: 'OPTED_IN', source: 'Daftar nomor broadcast', category: 'Marketing', consentAt: new Date().toISOString(),
      }) as Prisma.JsonValue;
      return { ...c, metadata };
    });
  }

  /** Simpan kontak baru & izin dari daftar nomor, lalu kembalikan target dengan id asli. */
  private async saveListTargets<T extends { id: string; name: string; phone: string | null; metadata: unknown }>(companyId: string, targets: T[]) {
    const fresh = targets.filter(t => t.id.startsWith('new:'));
    await prisma.contact.createMany({
      data: fresh.map(t => ({ companyId, phone: t.phone!, name: t.name, sourceChannel: 'IMPORT', metadata: t.metadata as Prisma.InputJsonValue })),
      skipDuplicates: true,
    });
    await prisma.$transaction(targets.filter(t => !t.id.startsWith('new:')).map(t =>
      prisma.contact.update({ where: { id: t.id }, data: { metadata: t.metadata as Prisma.InputJsonValue } })));
    const saved = await prisma.contact.findMany({ where: { companyId, phone: { in: fresh.map(t => t.phone!) } }, select: { id: true, phone: true } });
    const ids = new Map(saved.map(c => [c.phone, c.id]));
    return targets.map(t => (t.id.startsWith('new:') ? { ...t, id: ids.get(t.phone)! } : t));
  }

  /**
   * Hitung audiens + kelayakan tiap kontak (Eligible / Review / Suppressed).
   * Dipakai preview di UI dan saat campaign dibuat (snapshot penerima).
   */
  async evaluateAudience(companyId: string, channelId: string, audience: AudienceFilter = {}, settingsRaw?: unknown, message = '', isTemplate = false) {
    const channel = await this.assertChannel(companyId, channelId);
    const settings = normalizeSettings(settingsRaw);
    const list = audience.numbers !== undefined ? parseNumberList(audience.numbers) : null;
    if (list && list.total > MAX_NUMBERS) throw createError(`Maksimal ${MAX_NUMBERS} nomor per campaign`, 400);
    const contacts = list ? await this.listContacts(companyId, list.entries, !!audience.consented) : await this.filteredContacts(companyId, channelId, audience);
    const ids = contacts.map(c => c.id);

    // Duplicate protection: pesan identik yang sudah terkirim dalam 7 hari.
    const dupSet = new Set<string>();
    if (settings.duplicateProtection && message.trim() && ids.length) {
      const dups = await prisma.broadcastRecipient.findMany({
        where: { status: 'SENT', sentAt: { gte: new Date(Date.now() - 7 * DAY) }, broadcast: { companyId, message: message.trim() } },
        select: { contactId: true },
      });
      dups.forEach(d => dupSet.add(d.contactId));
    }

    // Kanal resmi: pesan bebas hanya dalam 24 jam sejak pesan masuk terakhir.
    // Template resmi tidak terikat jendela 24 jam.
    const official = channel.type === 'WHATSAPP' && !isTemplate;
    const lastInbound = new Map<string, Date>();
    if (official && ids.length) {
      const convs = await prisma.conversation.findMany({ where: { channelId, contactId: { in: ids } }, select: { id: true, contactId: true } });
      const grouped = await prisma.message.groupBy({
        by: ['conversationId'],
        where: { conversationId: { in: convs.map(c => c.id) }, direction: 'INBOUND' },
        _max: { sentAt: true },
      });
      const byConv = new Map(convs.map(c => [c.id, c.contactId]));
      for (const g of grouped) {
        const contactId = byConv.get(g.conversationId)!;
        const at = g._max.sentAt;
        if (at && (!lastInbound.has(contactId) || lastInbound.get(contactId)! < at)) lastInbound.set(contactId, at);
      }
    }

    const evaluated = contacts.map(c => ({
      ...c,
      ...classifyContact(c, {
        settings,
        officialChannel: official,
        lastInboundAt: lastInbound.get(c.id),
        duplicate: dupSet.has(c.id),
      }),
    }));
    const count = (s: Eligibility) => evaluated.filter(e => e.status === s).length;
    const reasons: Record<string, number> = {};
    evaluated.filter(e => e.status !== 'ELIGIBLE').forEach(e => { reasons[e.reason] = (reasons[e.reason] ?? 0) + 1; });
    if (list?.invalid) reasons['Baris tidak valid'] = list.invalid;
    if (list?.duplicates) reasons['Nomor ganda di daftar'] = list.duplicates;

    return {
      channel,
      settings,
      evaluated,
      summary: {
        total: evaluated.length,
        eligible: count('ELIGIBLE'),
        review: count('REVIEW'),
        suppressed: count('SUPPRESSED'),
        willSend: count('ELIGIBLE') + (settings.requireOptIn ? 0 : count('REVIEW')),
        reasons,
      },
    };
  }

  async preview(companyId: string, dto: CreateBroadcastDto) {
    const { summary, settings, channel } = await this.evaluateAudience(companyId, dto.channelId, dto.audience, dto.settings, dto.message, !!dto.template);
    // Isi template sudah direview Meta: saran konten tidak berlaku.
    const content = dto.template ? { errors: [] as string[], warnings: [] as string[] } : validateContent(dto.message ?? '');
    const warnings = [...content.warnings];
    if (channel.type === 'WHATSAPP_UNOFFICIAL') {
      warnings.push('WhatsApp Unofficial (Baileys) berisiko lebih tinggi untuk broadcast. Gunakan hanya untuk kontak yang sudah memberi izin; WhatsApp Cloud API lebih disarankan.');
    }
    if (!settings.requireOptIn && summary.review) warnings.push(`${summary.review} kontak belum tercatat izinnya tetapi akan ikut dikirimi.`);
    if (summary.willSend > settings.dailyLimit) {
      warnings.push(`Penerima (${summary.willSend}) melebihi batas harian ${settings.dailyLimit}; pengiriman otomatis dilanjutkan esok hari.`);
    }
    return { summary, errors: content.errors, warnings };
  }

  async create(companyId: string, userId: string, dto: CreateBroadcastDto) {
    if (!dto.name?.trim()) throw createError('Nama campaign wajib diisi', 400);
    let message = (dto.message ?? '').trim();
    let template: TemplateSelection | null = null;
    let headerImage: string | null = null;
    if (dto.template) {
      // Isi pesan diambil dari template di server, bukan dari kiriman klien.
      const found = (await this.officialTemplates(companyId, dto.channelId))
        .find(t => t.name === dto.template!.name && t.language === dto.template!.language && t.status === 'APPROVED');
      if (!found) throw createError('Template tidak ditemukan atau belum disetujui', 400);
      const params = (dto.template.params ?? []).map(p => String(p).replace(/\s+/g, ' ').trim());
      if (params.length !== found.slots.length || params.some(p => !p)) throw createError('Semua variabel template wajib diisi', 400);
      template = { name: found.name, language: found.language, params };
      if (found.headerFormat === 'IMAGE') {
        headerImage = dto.mediaUrl?.trim() || null;
        if (!headerImage || !/^https:\/\//i.test(headerImage)) throw createError('Template ini wajib disertai gambar header (alamat https publik)', 400);
      }
      message = renderTemplate(found, params);
    } else {
      const { errors } = validateContent(message);
      if (errors.length) throw createError(errors.join(', '), 400);
    }
    const { evaluated, settings } = await this.evaluateAudience(companyId, dto.channelId, dto.audience, dto.settings, message, !!template);
    let targets = evaluated.filter(e => e.status === 'ELIGIBLE' || (!settings.requireOptIn && e.status === 'REVIEW'));
    if (!targets.length) throw createError('Tidak ada kontak yang layak menerima campaign ini', 400);

    const scheduledAt = dto.scheduledAt ? new Date(dto.scheduledAt) : new Date();
    if (Number.isNaN(scheduledAt.getTime())) throw createError('Jadwal tidak valid', 400);

    if (dto.audience?.numbers !== undefined) targets = await this.saveListTargets(companyId, targets);
    const audience = dto.audience?.numbers !== undefined ? { source: 'list' } : dto.audience ?? {};

    return prisma.$transaction(async tx => {
      const broadcast = await tx.broadcast.create({
        data: {
          companyId,
          channelId: dto.channelId,
          createdById: userId,
          name: dto.name.trim(),
          message,
          mediaUrl: template ? headerImage : dto.mediaUrl?.trim() || null,
          ...(template ? { template: template as unknown as Prisma.InputJsonValue } : {}),
          status: dto.draft ? 'DRAFT' : 'SCHEDULED',
          audience: audience as Prisma.InputJsonValue,
          settings: settings as unknown as Prisma.InputJsonValue,
          scheduledAt,
          totalRecipients: targets.length,
        },
      });
      await tx.broadcastRecipient.createMany({
        data: targets.map(t => ({ broadcastId: broadcast.id, contactId: t.id, phone: t.phone!, name: t.name })),
        skipDuplicates: true,
      });
      return broadcast;
    });
  }

  private async setStatus(companyId: string, id: string, from: string[], data: Prisma.BroadcastUpdateInput) {
    const b = await prisma.broadcast.findFirst({ where: { id, companyId } });
    if (!b) throw createError('Campaign tidak ditemukan', 404);
    if (!from.includes(b.status)) throw createError(`Campaign berstatus ${b.status} tidak bisa diubah`, 400);
    return prisma.broadcast.update({ where: { id }, data });
  }

  pause(companyId: string, id: string) {
    return this.setStatus(companyId, id, ['SCHEDULED', 'RUNNING'], { status: 'PAUSED', pauseReason: 'Dijeda manual' });
  }

  resume(companyId: string, id: string) {
    return this.setStatus(companyId, id, ['PAUSED', 'DRAFT'], { status: 'SCHEDULED', pauseReason: null });
  }

  async cancel(companyId: string, id: string) {
    const b = await this.setStatus(companyId, id, ['DRAFT', 'SCHEDULED', 'RUNNING', 'PAUSED'], { status: 'CANCELLED', completedAt: new Date() });
    const { count } = await prisma.broadcastRecipient.updateMany({
      where: { broadcastId: id, status: 'PENDING' },
      data: { status: 'SKIPPED', error: 'Campaign dibatalkan' },
    });
    return prisma.broadcast.update({ where: { id: b.id }, data: { skippedCount: { increment: count } } });
  }

  async remove(companyId: string, id: string) {
    const b = await prisma.broadcast.findFirst({ where: { id, companyId } });
    if (!b) throw createError('Campaign tidak ditemukan', 404);
    if (b.status === 'RUNNING') throw createError('Jeda atau batalkan campaign sebelum menghapus', 400);
    await prisma.broadcast.delete({ where: { id } });
  }

  // --- Contact Health & Permission ---

  async contacts(companyId: string, q: { search?: string; status?: string; page?: number; limit?: number }) {
    const page = Math.max(1, q.page ?? 1);
    const limit = Math.min(100, Math.max(1, q.limit ?? 25));
    const settings = normalizeSettings({});
    const rows = await prisma.contact.findMany({
      where: {
        companyId,
        ...(q.search ? { OR: [{ name: { contains: q.search } }, { phone: { contains: q.search } }] } : {}),
      },
      select: { id: true, name: true, phone: true, sourceChannel: true, metadata: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 20000,
    });
    const all = rows.map(r => {
      const { metadata, ...rest } = r;
      return { ...rest, consent: consentOf(metadata), ...classifyContact(r, { settings }) };
    });
    const counts = {
      all: all.length,
      eligible: all.filter(a => a.status === 'ELIGIBLE').length,
      review: all.filter(a => a.status === 'REVIEW').length,
      suppressed: all.filter(a => a.status === 'SUPPRESSED').length,
    };
    const filtered = q.status && q.status !== 'all' ? all.filter(a => a.status === q.status!.toUpperCase()) : all;
    return { data: filtered.slice((page - 1) * limit, page * limit), total: filtered.length, page, limit, counts };
  }

  async updateConsent(companyId: string, contactIds: string[], action: ConsentAction, source?: string, category?: string) {
    if (!contactIds?.length) throw createError('Pilih minimal satu kontak', 400);
    const now = new Date().toISOString();
    const patch: Record<ConsentAction, Parameters<typeof withConsent>[1]> = {
      opt_in: { status: 'OPTED_IN', source: source || 'Manual', category: category || 'Marketing', consentAt: now, unsubscribedAt: undefined },
      opt_out: { status: 'OPTED_OUT', unsubscribedAt: now },
      blacklist: { blacklisted: true },
      unblacklist: { blacklisted: false },
      reset: { status: 'UNKNOWN', source: undefined, consentAt: undefined },
    };
    const contacts = await prisma.contact.findMany({ where: { companyId, id: { in: contactIds } }, select: { id: true, metadata: true } });
    await prisma.$transaction(
      contacts.map(c => prisma.contact.update({ where: { id: c.id }, data: { metadata: withConsent(c.metadata, patch[action]) as Prisma.InputJsonValue } }))
    );
    return { updated: contacts.length };
  }

  /** Impor kontak opt-in: satu baris "nomor,nama" (nama opsional). */
  async importOptIn(companyId: string, text: string, source?: string, category?: string) {
    const lines = (text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lines.length) throw createError('Isi daftar kontak', 400);
    if (lines.length > 5000) throw createError('Maksimal 5000 baris per impor', 400);
    const consent = { status: 'OPTED_IN' as const, source: source?.trim() || 'Impor', category: category || 'Marketing', consentAt: new Date().toISOString() };
    let imported = 0;
    const invalid: string[] = [];
    for (const line of lines) {
      const [rawPhone, ...nameParts] = line.split(/[,;\t]/);
      const phone = normalizePhone(rawPhone ?? '');
      if (!isValidPhone(phone)) { invalid.push(line); continue; }
      const name = nameParts.join(' ').trim() || phone;
      const existing = await prisma.contact.findUnique({ where: { companyId_phone: { companyId, phone } } });
      if (existing) {
        // Jangan menimpa opt-out / blacklist yang sudah tercatat.
        const c = consentOf(existing.metadata);
        if (c.status === 'OPTED_OUT' || c.blacklisted) { invalid.push(`${line} (sudah berhenti/blacklist)`); continue; }
        await prisma.contact.update({ where: { id: existing.id }, data: { metadata: withConsent(existing.metadata, consent) as Prisma.InputJsonValue } });
      } else {
        await prisma.contact.create({ data: { companyId, phone, name, sourceChannel: 'IMPORT', metadata: withConsent({}, consent) as Prisma.InputJsonValue } });
      }
      imported++;
    }
    return { imported, invalid };
  }
}

export const broadcastService = new BroadcastService();
