import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { CustomField, FieldType, FIELD_TYPE_LABEL } from './api';

export interface FieldDraft { key: string; id?: string; name: string; type: FieldType; options: string }

export const toDrafts = (fields?: CustomField[] | null): FieldDraft[] =>
  (fields ?? []).map(f => ({ key: f.id, id: f.id, name: f.name, type: f.type, options: f.options.join(', ') }));
export const fromDrafts = (drafts: FieldDraft[]) =>
  drafts.map(({ id, name, type, options }) => ({ id, name, type, options: type === 'SELECT' ? options.split(',').map(o => o.trim()).filter(Boolean) : [] }));

const INPUT = 'w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm focus:border-primary/50 focus:outline-none disabled:bg-gray-50 disabled:text-gray-500';
const ICON_BTN = 'rounded p-1.5 text-gray-400 hover:bg-gray-100 disabled:opacity-30';

/** Editor daftar kolom kustom deal di pengaturan pipeline. */
export default function CustomFieldsEditor({ fields, onChange }: { fields: FieldDraft[]; onChange: (f: FieldDraft[]) => void }) {
  const patch = (key: string, p: Partial<FieldDraft>) => onChange(fields.map(f => (f.key === key ? { ...f, ...p } : f)));
  const move = (i: number, dir: -1 | 1) => {
    const n = [...fields];
    [n[i], n[i + dir]] = [n[i + dir], n[i]];
    onChange(n);
  };
  const remove = (f: FieldDraft) => {
    if (f.id && !confirm(`Hapus kolom "${f.name}"? Isinya di semua deal tidak akan tampil lagi.`)) return;
    onChange(fields.filter(x => x.key !== f.key));
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-medium text-gray-600">Kolom kustom deal</p>
        <button type="button" onClick={() => onChange([...fields, { key: `new-${Date.now()}`, name: '', type: 'TEXT', options: '' }])}
          className="flex items-center gap-1 text-xs text-primary hover:underline"><Plus className="h-3.5 w-3.5" />Tambah kolom</button>
      </div>
      {!fields.length && <p className="rounded-lg border border-dashed border-gray-300 p-3 text-xs text-gray-500">Belum ada kolom. Tambahkan data yang ingin dicatat tim, misalnya Program atau Kota asal.</p>}
      <ul className="space-y-2">
        {fields.map((f, i) => (
          <li key={f.key} className="rounded-lg border border-gray-200 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <input value={f.name} maxLength={60} aria-label="Nama kolom" placeholder="Nama kolom, mis. Program" onChange={e => patch(f.key, { name: e.target.value })} className={`${INPUT} min-w-[140px] flex-1`} />
              <select value={f.type} disabled={!!f.id} aria-label="Jenis kolom" title={f.id ? 'Jenis kolom tidak bisa diubah setelah disimpan' : undefined}
                onChange={e => patch(f.key, { type: e.target.value as FieldType })} className={`${INPUT} !w-28`}>
                {Object.entries(FIELD_TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <div className="flex">
                <button type="button" aria-label="Naikkan" disabled={i === 0} onClick={() => move(i, -1)} className={ICON_BTN}><ArrowUp className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label="Turunkan" disabled={i === fields.length - 1} onClick={() => move(i, 1)} className={ICON_BTN}><ArrowDown className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label="Hapus kolom" onClick={() => remove(f)} className={`${ICON_BTN} hover:bg-red-50 hover:text-red-500`}><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </div>
            {f.type === 'SELECT' && (
              <input value={f.options} aria-label="Pilihan" placeholder="Pilihan, pisahkan dengan koma. Mis. Kelas online, Kelas karyawan"
                onChange={e => patch(f.key, { options: e.target.value })} className={`${INPUT} mt-2`} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
