import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { profileOf, profileSearch } from './contact-profile';
import { createError } from '../../middlewares/error.middleware';

export interface ContactFilter { search?: string; sourceChannel?: string; leadSourceId?: string }
export type GroupBy = 'channel' | 'lead';

/** Filter tabel Kontak, dipakai daftar maupun export supaya isinya selalu sama. */
export function contactWhere(companyId: string, { search, sourceChannel, leadSourceId }: ContactFilter): Prisma.ContactWhereInput {
  return {
    companyId,
    ...(sourceChannel && { sourceChannel }),
    ...(leadSourceId && { leadSourceId: leadSourceId === 'none' ? null : leadSourceId }),
    ...(search && { OR: [{ name: { contains: search } }, { phone: { contains: search } }, { email: { contains: search } }, ...profileSearch(search)] }),
  };
}

const MAX_ROWS = 50_000;
/** Kunci kelompok untuk kontak yang sumbernya kosong. */
const NONE = 'none';
const CHANNEL_NAME: Record<string, string> = {
  WHATSAPP: 'WhatsApp Business', WHATSAPP_UNOFFICIAL: 'WhatsApp Unofficial', INSTAGRAM: 'Instagram',
  FACEBOOK: 'Facebook', TIKTOK: 'TikTok', MANUAL: 'Ditambah manual',
};
const channelName = (c: string | null) => (c ? CHANNEL_NAME[c] ?? c : 'Tanpa sumber');

/** Jumlah kontak per sumber sesuai filter aktif, untuk pilihan di dialog download. */
export async function exportSummary(companyId: string, filter: ContactFilter) {
  const where = contactWhere(companyId, filter);
  const [channels, leads, sources] = await Promise.all([
    prisma.contact.groupBy({ by: ['sourceChannel'], where, _count: { _all: true } }),
    prisma.contact.groupBy({ by: ['leadSourceId'], where, _count: { _all: true } }),
    prisma.leadSource.findMany({ where: { companyId }, select: { id: true, name: true } }),
  ]);
  const leadName = new Map(sources.map(s => [s.id, s.name]));
  const sort = <T extends { key: string; count: number }>(rows: T[]) =>
    rows.sort((a, b) => Number(a.key === NONE) - Number(b.key === NONE) || b.count - a.count);
  return {
    channel: sort(channels.map(c => ({ key: c.sourceChannel ?? NONE, name: channelName(c.sourceChannel), count: c._count._all }))),
    lead: sort(leads.map(l => ({ key: l.leadSourceId ?? NONE, name: l.leadSourceId ? leadName.get(l.leadSourceId) ?? 'Sumber lead' : 'Tanpa sumber lead', count: l._count._all }))),
  };
}

/** Nama sheet Excel: maksimal 31 huruf, tanpa karakter terlarang, dan tidak boleh kembar. */
function sheetName(raw: string, used: Set<string>) {
  const base = raw.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim() || 'Kontak';
  let name = base.slice(0, 31).trim();
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 31 - ` (${i})`.length).trim()} (${i})`;
  used.add(name.toLowerCase());
  return name;
}

/** Satu file .xlsx, satu sheet per sumber yang dipilih. */
export async function exportContacts(companyId: string, filter: ContactFilter, groupBy: GroupBy, keys: string[]): Promise<Buffer> {
  const groups = (await exportSummary(companyId, filter))[groupBy].filter(g => keys.includes(g.key));
  const total = groups.reduce((n, g) => n + g.count, 0);
  if (!total) throw createError('Tidak ada kontak untuk sumber yang dipilih', 400);
  if (total > MAX_ROWS) throw createError(`Maksimal ${MAX_ROWS.toLocaleString('id-ID')} kontak sekali download. Pilih sumber lebih sedikit.`, 400);

  const wb = new ExcelJS.Workbook();
  const used = new Set<string>();
  for (const g of groups) {
    const value = g.key === NONE ? null : g.key;
    const rows = await prisma.contact.findMany({
      where: { AND: [contactWhere(companyId, filter), groupBy === 'channel' ? { sourceChannel: value } : { leadSourceId: value }] },
      select: {
        name: true, phone: true, email: true, sourceChannel: true, firstContactDate: true, totalMessages: true, metadata: true,
        leadSource: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const ws = wb.addWorksheet(sheetName(g.name, used), { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Kontak', key: 'name', width: 28 },
      { header: 'Nama lengkap', key: 'fullName', width: 28 },
      { header: 'Usia', key: 'age', width: 10 },
      { header: 'Asal kota', key: 'city', width: 20 },
      { header: 'Pendidikan terakhir', key: 'education', width: 22 },
      // Format teks supaya nomor panjang tidak berubah jadi 6,28E+12.
      { header: 'Nomor', key: 'phone', width: 18, style: { numFmt: '@' } },
      { header: 'Email', key: 'email', width: 26 },
      { header: 'Sumber', key: 'source', width: 20 },
      { header: 'Sumber lead', key: 'lead', width: 22 },
      { header: 'WhatsApp ID', key: 'waId', width: 32, style: { numFmt: '@' } },
      { header: 'Kontak pertama', key: 'first', width: 16, style: { numFmt: 'dd/mm/yyyy' } },
      { header: 'Jumlah pesan', key: 'messages', width: 14 },
    ];
    ws.getRow(1).font = { bold: true };
    ws.autoFilter = { from: 'A1', to: 'L1' };
    for (const c of rows) {
      const p = profileOf(c.metadata);
      ws.addRow({
        name: c.name, fullName: p.name ?? '', age: p.age ?? '', city: p.city ?? '', education: p.education ?? '', phone: c.phone ?? '', email: c.email ?? '', source: channelName(c.sourceChannel), lead: c.leadSource?.name ?? '',
        waId: (c.metadata as { whatsappId?: string } | null)?.whatsappId ?? '',
        // Excel tidak mengenal zona waktu: geser ke WIB supaya tanggalnya benar.
        first: new Date(c.firstContactDate.getTime() + 7 * 3_600_000), messages: c.totalMessages,
      });
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
