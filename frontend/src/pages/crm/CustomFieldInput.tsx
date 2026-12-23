import { CustomField, CustomValue } from './api';

/** Isian satu kolom kustom sesuai jenisnya. null = kosong. */
export default function CustomFieldInput({ field, value, onChange, className, autoFocus }: {
  field: CustomField; value: CustomValue | null; onChange: (v: CustomValue | null) => void; className: string; autoFocus?: boolean;
}) {
  if (field.type === 'CHECKBOX') {
    return <input type="checkbox" aria-label={field.name} checked={value === true} onChange={e => onChange(e.target.checked || null)} className="h-4 w-4 accent-primary" />;
  }
  if (field.type === 'SELECT') {
    const v = value == null ? '' : String(value);
    return (
      <select autoFocus={autoFocus} aria-label={field.name} value={v} onChange={e => onChange(e.target.value || null)} className={className}>
        <option value="">–</option>
        {/* Pilihan yang sudah dihapus dari pengaturan tetap terlihat di deal lama. */}
        {v && !field.options.includes(v) && <option value={v}>{v}</option>}
        {field.options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  return (
    <input autoFocus={autoFocus} aria-label={field.name} className={className}
      type={field.type === 'NUMBER' ? 'number' : field.type === 'DATE' ? 'date' : 'text'} step="any" maxLength={500}
      value={value == null ? '' : String(value)}
      onChange={e => onChange(e.target.value === '' ? null : field.type === 'NUMBER' ? Number(e.target.value) : e.target.value)} />
  );
}
