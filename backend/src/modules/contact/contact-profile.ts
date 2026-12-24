import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import logger from '../../utils/logger';

/**
 * Data diri dari formulir di chat ("Nama: … / Usia: … / Asal Kota: … / Pendidikan Terakhir: …").
 * Disimpan di `contact.metadata.profile`; bagian yang tidak diisi pelanggan tidak disimpan.
 * Hanya membaca teks yang benar-benar dikirim pelanggan, tidak menebak.
 */
export const PROFILE_FIELDS = ['name', 'age', 'city', 'education'] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];
export type ContactProfile = Partial<Record<ProfileField, string>>;

const LABEL_FIELD: [RegExp, ProfileField][] = [
  [/^nama/i, 'name'],
  [/^(usia|umur)/i, 'age'],
  [/^pendidikan/i, 'education'],
  [/./, 'city'],
];
// Label di awal baris atau di tengah kalimat ("Nama: Budi Usia: 25"), boleh ditebalkan (*Nama*:).
const LABEL_RE = /(?<![\p{L}\p{N}])(nama(?:[ \t]+(?:lengkap|panggilan))?|usia|umur|asal[ \t]+(?:kota|daerah)|kota(?:[ \t]+asal)?|asal|domisili|pendidikan(?:[ \t]+terakhir)?)[ \t]*[*_]*[ \t]*[:=][ \t]*[*_]*/giu;

const AGE_RE = /^(?:usia|umur)?\D{0,3}(\d{1,2})\s*(?:th|thn|tahun)?\W*$/i;

function clean(field: ProfileField, raw: string): string | undefined {
  const value = raw.replace(/[*_~`]/g, '').replace(/\s+/g, ' ').replace(/^[\s.,;:\-–]+|[\s,;:\-–]+$/g, '').trim().slice(0, 80);
  // Kosong, "...", "-", atau pertanyaan balik ("kota: mana kak?") = tidak diisi.
  if (!/[\p{L}\p{N}]/u.test(value) || value.includes('?')) return undefined;
  if (field === 'age') return value.match(AGE_RE)?.[1] ?? (/\d/.test(value) ? value.slice(0, 40) : undefined);
  return value;
}

/** Label formulir yang ada di teks, beserta isinya (bisa kosong). */
function readLabels(text: string): { field: ProfileField; value: string; below: string }[] {
  const hits = [...text.matchAll(LABEL_RE)];
  return hits.map((m, i) => {
    const rest = text.slice(m.index! + m[0].length, hits[i + 1]?.index ?? text.length);
    // Nomor/tanda daftar milik label berikutnya ("2. " atau "- ") bukan bagian jawaban.
    const [same, ...next] = rest.replace(/\n[ \t]*(?:\d+[.)]|[-•*])[ \t]*$/, '').split('\n');
    return { field: LABEL_FIELD.find(([re]) => re.test(m[1]))![1], value: same, below: next.find(l => l.trim()) ?? '' };
  });
}

/** Baca formulir berlabel. Kosong bila teks bukan formulir. */
export function parseProfile(text: string): ContactProfile {
  const labels = readLabels(text.replace(/\r/g, ''));
  const distinct = new Set(labels.map(l => l.field)).size;
  // Satu label saja diterima kalau memang hanya itu isi pesannya, mis. koreksi "Usia: 25".
  if (distinct < 2 && !(distinct === 1 && text.trim().split('\n').length === 1 && text.trim().search(LABEL_RE) === 0)) return {};
  // Jawaban ditulis di bawah label, bukan di sampingnya.
  const useBelow = labels.every(l => !clean(l.field, l.value)) && labels.filter(l => clean(l.field, l.below)).length >= 2;
  const profile: ContactProfile = {};
  for (const l of labels) {
    const value = clean(l.field, useBelow ? l.below : l.value);
    if (value) profile[l.field] = value;
  }
  return profile;
}

/** Jawaban tanpa label ("Budi, 25, Cianjur, SMA") dipecah per bagian; null bila bentuknya tidak seperti itu. */
function plainParts(text: string): string[] | null {
  const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
  const parts = (lines.length > 1 ? lines : text.split(/[,/]/)).map(s => s.replace(/^\d+[.)]\s+/, '').trim()).filter(Boolean);
  return parts.length >= 3 && parts.length <= 4 && parts.every(p => p.length <= 60) && parts.some(p => AGE_RE.test(p)) ? parts : null;
}

/** Cocokkan jawaban tanpa label dengan urutan label di formulir yang baru dikirim admin. */
export function parseUnlabeled(text: string, template: string): ContactProfile {
  const parts = plainParts(text);
  const order = [...new Set(readLabels(template).map(l => l.field))];
  if (!parts || order.length !== parts.length || !AGE_RE.test(parts[order.indexOf('age')] ?? '')) return {};
  const profile: ContactProfile = {};
  order.forEach((field, i) => { const v = clean(field, parts[i]); if (v) profile[field] = v; });
  return profile;
}

/** Gabungkan ke metadata langsung di database supaya isi metadata lain tidak tertimpa. null = hapus. */
export async function saveProfile(companyId: string, contactId: string, profile: Partial<Record<ProfileField, string | null>>) {
  const patch = JSON.stringify({ profile });
  await prisma.$executeRaw`UPDATE contacts SET metadata = JSON_MERGE_PATCH(COALESCE(metadata, '{}'), ${patch}) WHERE id = ${contactId} AND companyId = ${companyId}`;
}

/** Isian manual dari halaman Kontak: kolom yang dikosongkan ikut dihapus. */
export function manualProfile(raw: unknown): Partial<Record<ProfileField, string | null>> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(PROFILE_FIELDS.filter(f => f in r).map(f => [f, String(r[f] ?? '').trim().slice(0, 80) || null]));
}

/** Dipanggil untuk setiap pesan masuk. */
export async function captureProfile(input: { companyId: string; contactId: string; conversationId: string; text?: string | null }) {
  const text = input.text?.trim();
  if (!text || text.length > 2000) return;
  try {
    let profile = parseProfile(text);
    if (!Object.keys(profile).length && plainParts(text)) {
      const recent = await prisma.message.findMany({
        where: { conversationId: input.conversationId, direction: 'OUTBOUND' }, orderBy: { sentAt: 'desc' }, take: 3, select: { content: true },
      });
      const template = recent.find(m => new Set(readLabels(m.content ?? '').map(l => l.field)).size >= 3);
      if (template) profile = parseUnlabeled(text, template.content!);
    }
    if (!Object.keys(profile).length) return;
    await saveProfile(input.companyId, input.contactId, profile);
    logger.info('Data diri tersimpan dari chat', { contactId: input.contactId, fields: Object.keys(profile) });
  } catch (err) {
    logger.error('Gagal menyimpan data diri', { contactId: input.contactId, error: err instanceof Error ? err.message : String(err) });
  }
}

/** Baca formulir dari chat lama. Hanya mengisi yang masih kosong, tidak menimpa data yang sudah ada. */
export async function rescanProfiles(companyId: string) {
  const MAX = 20_000;
  const BATCH = 500;
  const found = new Map<string, ContactProfile>();
  let cursor: string | undefined;
  let scanned = 0;
  while (scanned < MAX) {
    const rows = await prisma.message.findMany({
      where: {
        direction: 'INBOUND', conversation: { companyId },
        AND: [{ OR: [{ content: { contains: 'nama' } }, { content: { contains: 'usia' } }, { content: { contains: 'umur' } }] }, { content: { contains: ':' } }],
      },
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take: BATCH, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      select: { id: true, content: true, conversation: { select: { contactId: true } } },
    });
    for (const m of rows) {
      const profile = (m.content ?? '').length <= 2000 ? parseProfile(m.content!) : {};
      // Terbaru dibaca lebih dulu, jadi isian yang lebih lama hanya melengkapi.
      if (Object.keys(profile).length) found.set(m.conversation.contactId, { ...profile, ...found.get(m.conversation.contactId) });
    }
    scanned += rows.length;
    if (rows.length < BATCH) break;
    cursor = rows[rows.length - 1].id;
  }
  let updated = 0;
  const ids = [...found.keys()];
  for (let i = 0; i < ids.length; i += BATCH) {
    const contacts = await prisma.contact.findMany({ where: { companyId, id: { in: ids.slice(i, i + BATCH) } }, select: { id: true, metadata: true } });
    for (const c of contacts) {
      const current = profileOf(c.metadata);
      const missing = Object.fromEntries(Object.entries(found.get(c.id)!).filter(([k]) => !current[k as ProfileField]));
      if (!Object.keys(missing).length) continue;
      await saveProfile(companyId, c.id, missing);
      updated += 1;
    }
  }
  return { scanned, updated };
}

export const profileOf = (metadata: unknown): ContactProfile => (metadata as { profile?: ContactProfile } | null)?.profile ?? {};

/** Pencarian di nama lengkap & kota. Teks JSON membedakan huruf besar/kecil, jadi dicoba beberapa bentuk. */
export function profileSearch(search: string): Prisma.ContactWhereInput[] {
  const s = search.trim();
  const forms = new Set([s, s.toLowerCase(), s.toUpperCase(), s.toLowerCase().replace(/(^|\s)\p{L}/gu, c => c.toUpperCase())]);
  return [...forms].flatMap(v => (['name', 'city'] as const).map(f => ({ metadata: { path: `$.profile.${f}`, string_contains: v } })));
}
