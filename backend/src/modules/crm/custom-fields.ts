import { randomUUID } from 'crypto';
import { createError } from '../../middlewares/error.middleware';

/** Kolom kustom deal, disimpan per pipeline (`pipelines.customFields`); isinya di `deals.customValues`. */
export const FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'SELECT', 'CHECKBOX'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export interface CustomField { id: string; name: string; type: FieldType; options: string[] }
export type CustomValue = string | number | boolean;
export type CustomValues = Record<string, CustomValue>;

const MAX_FIELDS = 30;
const MAX_OPTIONS = 50;

export const readFields = (raw: unknown): CustomField[] => (Array.isArray(raw) ? (raw as CustomField[]) : []);
export const readValues = (raw: unknown): CustomValues =>
  (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as CustomValues) : {});

/** Validasi daftar kolom dari form. Jenis kolom yang sudah tersimpan tidak bisa diubah supaya isinya tetap sah. */
export function normalizeFields(raw: unknown, existing: CustomField[]): CustomField[] {
  if (!Array.isArray(raw)) throw createError('Daftar kolom tidak valid', 400);
  if (raw.length > MAX_FIELDS) throw createError(`Maksimal ${MAX_FIELDS} kolom kustom`, 400);
  const names = new Set<string>();
  const used = new Set<string>();
  return raw.map(r => {
    const name = String(r?.name ?? '').trim().slice(0, 60);
    if (!name) throw createError('Nama kolom wajib diisi', 400);
    if (names.has(name.toLowerCase())) throw createError(`Nama kolom "${name}" dipakai dua kali`, 400);
    names.add(name.toLowerCase());
    const old = existing.find(f => f.id === r?.id && !used.has(f.id));
    if (old) used.add(old.id);
    const type: FieldType = old?.type ?? r?.type;
    if (!FIELD_TYPES.includes(type)) throw createError(`Jenis kolom "${name}" tidak valid`, 400);
    const options = type === 'SELECT'
      ? [...new Set<string>((Array.isArray(r?.options) ? r.options : []).map((o: unknown) => String(o ?? '').trim().slice(0, 80)).filter(Boolean))].slice(0, MAX_OPTIONS)
      : [];
    if (type === 'SELECT' && !options.length) throw createError(`Isi minimal satu pilihan untuk kolom "${name}"`, 400);
    return { id: old?.id ?? randomUUID(), name, type, options };
  });
}

function parseValue(f: CustomField, v: unknown): CustomValue | null {
  if (v === null || v === undefined || v === '') return null;
  const invalid = () => createError(`Isi kolom "${f.name}" tidak valid`, 400);
  switch (f.type) {
    case 'TEXT': return String(v).trim().slice(0, 500) || null;
    case 'NUMBER': {
      const n = Number(v);
      if (typeof v === 'boolean' || !Number.isFinite(n)) throw invalid();
      return n;
    }
    case 'DATE': {
      const s = String(v);
      const d = new Date(`${s}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw invalid();
      return s;
    }
    case 'SELECT':
      if (!f.options.includes(String(v))) throw invalid();
      return String(v);
    case 'CHECKBOX':
      if (typeof v !== 'boolean') throw invalid();
      return v || null;
  }
}

/** Gabungkan perubahan sebagian ke isi lama. `changed` = nama kolom yang benar-benar berubah. */
export function mergeValues(fields: CustomField[], current: CustomValues, patch: unknown): { values: CustomValues; changed: string[] } {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw createError('Isi kolom tidak valid', 400);
  const values = { ...current };
  const changed: string[] = [];
  for (const [id, raw] of Object.entries(patch)) {
    const f = fields.find(x => x.id === id);
    if (!f) throw createError('Kolom sudah tidak ada. Muat ulang halaman.', 400);
    if (raw === current[id]) continue; // termasuk pilihan lama yang sudah dihapus dari daftar
    const v = parseValue(f, raw);
    if (v === (current[id] ?? null)) continue;
    if (v === null) delete values[id]; else values[id] = v;
    changed.push(f.name);
  }
  return { values, changed };
}
