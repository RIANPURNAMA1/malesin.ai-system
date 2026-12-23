import { Deal, Pipeline } from './api';

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // Cegah formula injection saat dibuka di Excel; angka asli tidak disentuh.
  const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** Spasi setelah kode negara membuat Excel membacanya sebagai teks, bukan 6,28E+12. */
const phone = (p?: string | null) => (p && /^\d{8,}$/.test(p) ? `(+${p.slice(0, 2)}) ${p.slice(2)}` : p ?? '');
const STATUS = { OPEN: 'Terbuka', WON: 'Closing', LOST: 'Batal' };

export function dealsToCsv(pipeline: Pipeline, deals: Deal[]) {
  const fields = pipeline.customFields ?? [];
  const head = ['Deal', 'Kontak', 'Nomor', 'Tahap', 'Status', 'Nilai', 'Pemilik', ...fields.map(f => f.name),
    'Perkiraan closing', 'Follow-up berikutnya', 'Alasan batal', 'Dibuat', 'Closing pada', 'Aktivitas terakhir'];
  const rows = deals.map(d => [
    d.title, d.contact.name, phone(d.contact.phone), pipeline.stages.find(s => s.id === d.stageId)?.name, STATUS[d.status], d.value, d.owner?.name,
    ...fields.map(f => { const v = d.customValues?.[f.id]; return f.type === 'CHECKBOX' ? (v ? 'Ya' : 'Tidak') : v; }),
    d.expectedCloseAt?.slice(0, 10), stamp(d.reminders?.[0]?.dueAt), d.lostReason, stamp(d.createdAt), stamp(d.wonAt), stamp(d.lastActivityAt),
  ]);
  return `\uFEFF${[head, ...rows].map(r => r.map(cell).join(',')).join('\r\n')}`;
}

export function downloadDeals(pipeline: Pipeline, deals: Deal[]) {
  const url = URL.createObjectURL(new Blob([dealsToCsv(pipeline, deals)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `deal-${pipeline.name.replace(/[^\w-]+/g, '-').toLowerCase()}-${stamp(new Date().toISOString()).slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
