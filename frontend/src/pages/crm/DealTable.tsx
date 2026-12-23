import { useMemo, useState, ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, Loader2, Sparkles, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { ago, crmApi, CustomField, CustomValue, dateLabel, Deal, DealPatch, dueLabel, errMsg, isOverdue, Pipeline, rupiah, Stage } from './api';
import CustomFieldInput from './CustomFieldInput';
import { downloadDeals } from './exportDeals';
import LostReasonModal from './LostReasonModal';

const PAGE = 50;
const EDIT = 'w-full min-w-[120px] rounded border border-primary/50 bg-white px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20';
const FILTER = 'rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-700 focus:border-primary/50 focus:outline-none';
const EMPTY = <span className="text-gray-300">–</span>;

type SortValue = string | number | null;
interface Column { key: string; label: string; right?: boolean; sort: (d: Deal) => SortValue; cell: (d: Deal) => ReactNode }

/** Sel yang berubah jadi isian saat diklik. Enter/pindah fokus menyimpan, Esc membatalkan. */
function EditCell({ field, value, onSave, children, right }: {
  field: CustomField; value: CustomValue | null; onSave: (v: CustomValue | null) => void; children: ReactNode; right?: boolean;
}) {
  const [draft, setDraft] = useState<{ v: CustomValue | null } | null>(null);
  if (field.type === 'CHECKBOX') return <CustomFieldInput field={field} value={value} onChange={onSave} className="" />;
  if (!draft) {
    return (
      <button type="button" onClick={() => setDraft({ v: value })} aria-label={`Ubah ${field.name}`}
        className={`-mx-2 block w-[calc(100%+1rem)] max-w-[240px] truncate rounded px-2 py-1 hover:bg-primary/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${right ? 'text-right' : 'text-left'}`}>
        {children}
      </button>
    );
  }
  const commit = (v: CustomValue | null) => { setDraft(null); if (v !== value) onSave(v); };
  return (
    <div onBlur={() => commit(draft.v)}
      onKeyDown={e => { if (e.key === 'Enter') commit(draft.v); if (e.key === 'Escape') setDraft(null); }}>
      <CustomFieldInput autoFocus field={field} value={draft.v} className={EDIT} onChange={v => (field.type === 'SELECT' ? commit(v) : setDraft({ v }))} />
    </div>
  );
}

const builtin = (name: string, type: CustomField['type']): CustomField => ({ id: name, name, type, options: [] });
const F_VALUE = builtin('Nilai', 'NUMBER');
const F_CLOSE = builtin('Perkiraan closing', 'DATE');

function show(f: CustomField, v: CustomValue | null) {
  if (v === null) return EMPTY;
  return f.type === 'NUMBER' ? Number(v).toLocaleString('id-ID', { maximumFractionDigits: 6 }) : f.type === 'DATE' ? dateLabel(String(v)) : String(v);
}

/** Tampilan tabel pipeline: urutkan, filter, dan ubah langsung di sel. */
export default function DealTable({ pipeline, deals, users, isAdmin, onOpen, onMove, onPatch }: {
  pipeline: Pipeline; deals: Deal[]; users: { id: string; name: string }[]; isAdmin: boolean;
  onOpen: (id: string) => void; onMove: (deal: Deal, stage: Stage) => void; onPatch: (deal: Deal, patch: DealPatch) => void;
}) {
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: 'activity', desc: true });
  const [stageId, setStageId] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [lostStage, setLostStage] = useState<Stage | null>(null);

  const fields = useMemo(() => pipeline.customFields ?? [], [pipeline.customFields]);
  const stages = pipeline.stages;
  const val = (d: Deal, f: CustomField) => d.customValues?.[f.id] ?? null;

  const columns: Column[] = [
    {
      key: 'stage', label: 'Tahap', sort: d => stages.findIndex(s => s.id === d.stageId),
      cell: d => {
        const s = stages.find(x => x.id === d.stageId);
        return (
          <span className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ background: s?.color }} />
            <select aria-label={`Tahap ${d.title}`} value={d.stageId} onChange={e => onMove(d, stages.find(x => x.id === e.target.value)!)}
              className="max-w-[170px] cursor-pointer rounded bg-transparent py-1 text-sm hover:bg-primary/5 focus:outline-none focus:ring-2 focus:ring-primary/20">
              {stages.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </span>
        );
      },
    },
    {
      key: 'value', label: 'Nilai', right: true, sort: d => d.value || null,
      cell: d => (
        <EditCell right field={F_VALUE} value={d.value || null} onSave={v => onPatch(d, { value: Math.max(0, Math.round(Number(v) || 0)) })}>
          {d.value ? <span className="tabular-nums">{rupiah(d.value)}</span> : EMPTY}
        </EditCell>
      ),
    },
    {
      key: 'owner', label: 'Pemilik', sort: d => d.owner?.name ?? null,
      cell: d => (isAdmin ? (
        <select aria-label={`Pemilik ${d.title}`} value={d.ownerId ?? ''} onChange={e => onPatch(d, { ownerId: e.target.value || null })}
          className={`max-w-[150px] cursor-pointer rounded bg-transparent py-1 text-sm hover:bg-primary/5 focus:outline-none focus:ring-2 focus:ring-primary/20 ${d.ownerId ? '' : 'text-gray-400'}`}>
          <option value="">Belum ada</option>
          {d.owner && !users.some(u => u.id === d.ownerId) && <option value={d.owner.id}>{d.owner.name}</option>}
          {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      ) : d.owner?.name ?? EMPTY),
    },
    ...fields.map((f): Column => ({
      key: f.id, label: f.name, right: f.type === 'NUMBER',
      sort: d => { const v = val(d, f); return typeof v === 'boolean' ? Number(v) : v; },
      cell: d => (
        <EditCell right={f.type === 'NUMBER'} field={f} value={val(d, f)} onSave={v => onPatch(d, { customValues: { [f.id]: v } })}>{show(f, val(d, f))}</EditCell>
      ),
    })),
    {
      key: 'close', label: 'Perkiraan closing', sort: d => d.expectedCloseAt,
      cell: d => {
        const v = d.expectedCloseAt?.slice(0, 10) ?? null;
        return (
          <EditCell field={F_CLOSE} value={v} onSave={x => onPatch(d, { expectedCloseAt: x ? new Date(`${x}T12:00:00`).toISOString() : null })}>{show(F_CLOSE, v)}</EditCell>
        );
      },
    },
    {
      key: 'reminder', label: 'Follow-up', sort: d => d.reminders?.[0]?.dueAt ?? null,
      cell: d => {
        const r = d.reminders?.[0];
        return r ? <span title={r.note ?? undefined} className={`whitespace-nowrap ${isOverdue(r.dueAt) ? 'text-red-600' : ''}`}>{dueLabel(r.dueAt)}</span> : EMPTY;
      },
    },
    { key: 'activity', label: 'Aktivitas', sort: d => d.lastActivityAt, cell: d => <span className="whitespace-nowrap text-gray-500">{ago(d.lastActivityAt)}</span> },
  ];

  const sorter = sort.key === 'title' ? (d: Deal) => d.title : columns.find(c => c.key === sort.key)?.sort ?? ((d: Deal) => d.lastActivityAt);
  const rows = deals
    .filter(d => (!stageId || d.stageId === stageId) && fields.every(f => {
      const want = filters[f.id];
      if (!want) return true;
      const v = val(d, f);
      if (f.type === 'CHECKBOX') return (want === 'yes') === (v === true);
      return want === '__empty' ? v === null : v === want.slice(2);
    }))
    .map(d => ({ d, k: sorter(d) }))
    // Isi kosong selalu di bawah, apa pun arah urutannya.
    .sort((a, b) => {
      if (a.k === null || b.k === null) return a.k === b.k ? 0 : a.k === null ? 1 : -1;
      const c = typeof a.k === 'number' && typeof b.k === 'number' ? a.k - b.k : String(a.k).localeCompare(String(b.k), 'id', { numeric: true });
      return sort.desc ? -c : c;
    })
    .map(x => x.d);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages);
  const filtered = !!stageId || Object.values(filters).some(Boolean);

  const pageRows = rows.slice((current - 1) * PAGE, current * PAGE);
  // Hanya baris yang masih lolos filter yang dihitung terpilih, supaya tidak ada deal tersembunyi ikut berubah.
  const selected = rows.filter(d => picked.has(d.id));
  const pagePicked = pageRows.filter(d => picked.has(d.id)).length;
  const toggle = (ids: string[], on: boolean) => setPicked(s => {
    const n = new Set(s);
    ids.forEach(id => (on ? n.add(id) : n.delete(id)));
    return n;
  });

  const qc = useQueryClient();
  const bulk = useMutation({
    mutationFn: (body: { stageId?: string; lostReason?: string; ownerId?: string | null }) => crmApi.bulk(pipeline.id, selected.map(d => d.id), body),
    onSuccess: n => { setPicked(new Set()); toast.success(n ? `${n} deal diperbarui` : 'Tidak ada yang perlu diubah'); },
    onError: e => toast.error(errMsg(e)),
    onSettled: () => ['crm-board', 'crm-closing', 'crm-reminders', 'deal'].forEach(k => qc.invalidateQueries({ queryKey: [k] })),
  });
  const bulkStage = (stage: Stage) => {
    if (stage.kind === 'LOST') return setLostStage(stage);
    if (confirm(`Pindahkan ${selected.length} deal ke "${stage.name}"?`)) bulk.mutate({ stageId: stage.id });
  };
  const bulkOwner = (id: string) => {
    const name = users.find(u => u.id === id)?.name;
    if (confirm(name ? `Jadikan ${name} pemilik ${selected.length} deal?` : `Kosongkan pemilik ${selected.length} deal?`)) bulk.mutate({ ownerId: id || null });
  };

  const header = (key: string, label: string, right?: boolean) => (
    <button type="button" onClick={() => { setSort(s => ({ key, desc: s.key === key ? !s.desc : false })); setPage(1); }}
      className={`flex w-full items-center gap-1 whitespace-nowrap font-medium hover:text-gray-900 ${right ? 'justify-end' : ''}`}>
      {label}{sort.key === key && (sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
    </button>
  );
  const aria = (key: string) => (sort.key === key ? (sort.desc ? 'descending' as const : 'ascending' as const) : undefined);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-5 py-2">
        <select aria-label="Filter tahap" value={stageId} onChange={e => { setStageId(e.target.value); setPage(1); }} className={FILTER}>
          <option value="">Semua tahap</option>
          {stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {fields.filter(f => f.type === 'SELECT' || f.type === 'CHECKBOX').map(f => (
          <select key={f.id} aria-label={`Filter ${f.name}`} value={filters[f.id] ?? ''} onChange={e => { setFilters(x => ({ ...x, [f.id]: e.target.value })); setPage(1); }} className={FILTER}>
            <option value="">{f.name}: semua</option>
            {f.type === 'CHECKBOX'
              ? <><option value="yes">{f.name}: ya</option><option value="no">{f.name}: belum</option></>
              : <>{f.options.map(o => <option key={o} value={`v:${o}`}>{o}</option>)}<option value="__empty">{f.name}: kosong</option></>}
          </select>
        ))}
        {filtered && <button onClick={() => { setStageId(''); setFilters({}); setPage(1); }} className="text-xs text-primary hover:underline">Hapus filter</button>}
        <span className="ml-auto text-xs text-gray-500">{rows.length.toLocaleString('id-ID')} deal</span>
        {isAdmin && (
          <button disabled={!rows.length} onClick={() => downloadDeals(pipeline, selected.length ? selected : rows)}
            className="flex items-center gap-1.5 rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-40">
            <Download className="h-3.5 w-3.5" />{selected.length ? `Export ${selected.length} terpilih` : 'Export CSV'}
          </button>
        )}
      </div>

      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-primary/20 bg-primary/5 px-5 py-2 text-xs">
          <span className="font-medium text-gray-900">{selected.length} deal dipilih</span>
          {selected.length < rows.length && (
            <button onClick={() => toggle(rows.map(d => d.id), true)} className="text-primary hover:underline">Pilih semua {rows.length}</button>
          )}
          <select aria-label="Pindahkan yang dipilih" value="" disabled={bulk.isPending} onChange={e => bulkStage(stages.find(s => s.id === e.target.value)!)} className={FILTER}>
            <option value="" disabled>Pindah ke tahap…</option>
            {stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select aria-label="Ganti pemilik yang dipilih" value="" disabled={bulk.isPending} onChange={e => bulkOwner(e.target.value === '__none' ? '' : e.target.value)} className={FILTER}>
            <option value="" disabled>Ganti pemilik…</option>
            <option value="__none">Belum ada</option>
            {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          {bulk.isPending && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
          <button onClick={() => setPicked(new Set())} aria-label="Batalkan pilihan" className="ml-auto rounded p-1 text-gray-500 hover:bg-white"><X className="h-4 w-4" /></button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto scrollbar-thin">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead className="text-left text-xs text-gray-500">
            <tr>
              <th aria-sort={aria('title')} className="sticky left-0 top-0 z-20 border-b border-r border-gray-200 bg-gray-50 px-4 py-2.5">
                <span className="flex items-center gap-3">
                  {isAdmin && (
                    <input type="checkbox" aria-label="Pilih semua di halaman ini" className="h-4 w-4 flex-shrink-0 accent-primary"
                      ref={el => { if (el) el.indeterminate = pagePicked > 0 && pagePicked < pageRows.length; }}
                      checked={pageRows.length > 0 && pagePicked === pageRows.length} onChange={e => toggle(pageRows.map(d => d.id), e.target.checked)} />
                  )}
                  {header('title', 'Deal')}
                </span>
              </th>
              {columns.map(c => <th key={c.key} aria-sort={aria(c.key)} className="sticky top-0 z-10 border-b border-gray-200 bg-gray-50 px-4 py-2.5">{header(c.key, c.label, c.right)}</th>)}
            </tr>
          </thead>
          <tbody>
            {pageRows.map(d => (
              <tr key={d.id} className="group">
                <td className="sticky left-0 z-10 w-[160px] min-w-[160px] max-w-[160px] border-b border-r border-gray-100 bg-white px-4 py-2 group-hover:bg-gray-50 sm:w-[240px] sm:min-w-[240px] sm:max-w-[240px]">
                  <div className="flex items-center gap-3">
                  {isAdmin && <input type="checkbox" aria-label={`Pilih ${d.title}`} checked={picked.has(d.id)} onChange={e => toggle([d.id], e.target.checked)} className="h-4 w-4 flex-shrink-0 accent-primary" />}
                  <button onClick={() => onOpen(d.id)} className="block min-w-0 flex-1 text-left">
                    <span className="flex items-center gap-1.5 font-medium text-gray-900 hover:text-primary">
                      <span className="truncate">{d.title}</span>
                      {d.aiSuggestion && <Sparkles className="h-3.5 w-3.5 flex-shrink-0 text-violet-500" aria-label="Ada saran AI" />}
                    </span>
                    <span className="block truncate text-xs text-gray-500">{d.title !== d.contact.name ? `${d.contact.name} · ` : ''}{d.contact.phone || '-'}</span>
                  </button>
                  </div>
                </td>
                {columns.map(c => <td key={c.key} className={`border-b border-gray-100 px-4 py-2 text-gray-700 group-hover:bg-gray-50 ${c.right ? 'text-right' : ''}`}>{c.cell(d)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="px-5 py-10 text-center text-sm text-gray-500">{filtered ? 'Tidak ada deal yang cocok dengan filter ini.' : 'Belum ada deal.'}</p>}
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 border-t border-gray-200 px-5 py-2 text-xs text-gray-600">
          <button aria-label="Halaman sebelumnya" disabled={current <= 1} onClick={() => setPage(current - 1)} className="rounded-lg border border-gray-300 p-1.5 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
          <span className="tabular-nums">{current} / {pages}</span>
          <button aria-label="Halaman berikutnya" disabled={current >= pages} onClick={() => setPage(current + 1)} className="rounded-lg border border-gray-300 p-1.5 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
        </div>
      )}

      {lostStage && (
        <LostReasonModal stageName={`${lostStage.name} (${selected.length} deal)`} onCancel={() => setLostStage(null)}
          onConfirm={reason => { bulk.mutate({ stageId: lostStage.id, lostReason: reason }); setLostStage(null); }} />
      )}
    </div>
  );
}
