import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Copy, ExternalLink, Edit2, Trash2, RefreshCw, X, Link2, Info } from 'lucide-react';
import toast from 'react-hot-toast';
import { CrmTabs } from './PipelinePage';
import { Spinner } from '../components/ui/index';
import { leadSourceService, LeadSourcePayload } from '../services/index';
import type { LeadSource } from '../types';

const COLORS = ['#0e3f96', '#e44d8c', '#1877f2', '#000000', '#22c55e', '#f59e0b', '#8b5cf6', '#ef4444'];

const inputCls =
  'w-full rounded-md border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';

/** Link wa.me dengan teks bawaan berisi kata kunci. */
export function leadLink(source: Pick<LeadSource, 'phone' | 'message'>): string | null {
  if (!source.phone) return null;
  return `https://wa.me/${source.phone}?text=${encodeURIComponent(source.message)}`;
}

function normalize(text: string) {
  return ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

const EMPTY: LeadSourcePayload = { name: '', keyword: '', message: '', phone: '', color: COLORS[0], isActive: true };

function LeadSourceModal({ initial, onClose }: { initial: LeadSource | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<LeadSourcePayload>(
    initial
      ? { name: initial.name, keyword: initial.keyword, message: initial.message, phone: initial.phone ?? '', color: initial.color, isActive: initial.isActive }
      : EMPTY
  );
  // Pesan otomatis mengikuti kata kunci sampai pengguna mengubahnya sendiri.
  const [messageTouched, setMessageTouched] = useState(Boolean(initial));
  const set = (patch: Partial<LeadSourcePayload>) => setForm(f => ({ ...f, ...patch }));

  const keyword = form.keyword.trim();
  const message = messageTouched ? form.message : keyword ? `Halo kak, saya mau tanya info lebih lanjut (${keyword})` : '';
  const missingKeyword = keyword && message && !normalize(message).includes(normalize(keyword));
  const phoneDigits = (form.phone || '').replace(/\D/g, '');
  const preview = leadLink({ phone: phoneDigits.startsWith('0') ? `62${phoneDigits.slice(1)}` : phoneDigits || null, message });

  const save = useMutation({
    mutationFn: () => {
      const payload = { ...form, message };
      return initial ? leadSourceService.update(initial.id, payload) : leadSourceService.create(payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lead-sources'] });
      toast.success(initial ? 'Sumber lead diperbarui' : 'Sumber lead dibuat');
      onClose();
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Gagal menyimpan sumber lead'),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">{initial ? 'Edit sumber lead' : 'Sumber lead baru'}</h2>
          <button onClick={onClose} className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100" aria-label="Tutup"><X className="h-4 w-4" /></button>
        </div>

        <div className="space-y-4">
          <label className="block">
            <span className="text-sm font-medium text-gray-700">Nama sumber *</span>
            <input value={form.name} onChange={e => set({ name: e.target.value })} placeholder="Instagram Ads — Promo Desember" className={`${inputCls} mt-1`} />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-gray-700">Kata kunci *</span>
            <input value={form.keyword} onChange={e => set({ keyword: e.target.value })} placeholder="IG-DES" className={`${inputCls} mt-1 font-mono`} />
            <span className="mt-1 block text-xs text-gray-400">Kode unik yang ikut terkirim di pesan pelanggan. Pakai kode yang jarang diketik orang, mis. IG-DES, TT01, FBADS.</span>
          </label>
          <label className="block">
            <span className="text-sm font-medium text-gray-700">Nomor WhatsApp tujuan</span>
            <input value={form.phone ?? ''} onChange={e => set({ phone: e.target.value })} placeholder="62812xxxx" className={`${inputCls} mt-1`} />
            <span className="mt-1 block text-xs text-gray-400">Nomor WA yang terhubung di Connected Platforms. Dipakai untuk membuat link.</span>
          </label>
          <label className="block">
            <span className="text-sm font-medium text-gray-700">Pesan otomatis di link</span>
            <textarea
              rows={3}
              value={message}
              onChange={e => { setMessageTouched(true); set({ message: e.target.value }); }}
              className={`${inputCls} mt-1 resize-y`}
            />
            {missingKeyword && <span className="mt-1 block text-xs text-danger">Pesan harus memuat kata kunci &quot;{keyword}&quot;.</span>}
          </label>
          <div>
            <span className="text-sm font-medium text-gray-700">Warna</span>
            <div className="mt-1.5 flex gap-2">
              {COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => set({ color: c })}
                  className={`h-7 w-7 rounded-full border-2 ${form.color === c ? 'border-gray-900' : 'border-transparent'}`}
                  style={{ backgroundColor: c }}
                  aria-label={`Warna ${c}`}
                />
              ))}
            </div>
          </div>
          {preview && (
            <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
              <p className="mb-1 text-xs font-medium text-gray-500">Pratinjau link</p>
              <p className="break-all font-mono text-xs text-gray-700">{preview}</p>
            </div>
          )}
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50">Batal</button>
          <button
            onClick={() => save.mutate()}
            disabled={save.isPending || !form.name.trim() || !keyword || Boolean(missingKeyword)}
            className="gradient-btn px-5 py-2 text-sm disabled:opacity-50"
          >
            {save.isPending ? 'Menyimpan…' : 'Simpan'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function LeadSourcesPage() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<LeadSource | null | 'new'>(null);
  const { data: sources = [], isLoading } = useQuery({ queryKey: ['lead-sources'], queryFn: leadSourceService.list });

  const toggle = useMutation({
    mutationFn: (s: LeadSource) => leadSourceService.update(s.id, { isActive: !s.isActive }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lead-sources'] }),
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Gagal mengubah status'),
  });
  const remove = useMutation({
    mutationFn: (id: string) => leadSourceService.delete(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['lead-sources'] }); toast.success('Sumber lead dihapus'); },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Gagal menghapus'),
  });
  const rescan = useMutation({
    mutationFn: leadSourceService.rescan,
    onSuccess: res => {
      qc.invalidateQueries({ queryKey: ['lead-sources'] });
      qc.invalidateQueries({ queryKey: ['contacts'] });
      toast.success(res.message || 'Pindai ulang selesai');
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Gagal memindai ulang'),
  });

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(() => toast.success('Link disalin'), () => toast.error('Gagal menyalin'));
  };

  const totals = sources.reduce((a, s) => ({ total: a.total + s.stats.total, last30: a.last30 + s.stats.last30Days, won: a.won + s.stats.won }), { total: 0, last30: 0, won: 0 });

  return (
    <div className="h-full overflow-y-auto scrollbar-thin bg-gray-50">
      <div className="border-b border-gray-200 bg-white px-4 py-5 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <CrmTabs />
          <h1 className="text-xl font-semibold text-gray-900">Sumber Lead</h1>
          <div className="ml-auto flex gap-2">
            <button
              onClick={() => rescan.mutate()}
              disabled={rescan.isPending || !sources.length}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              title="Baca ulang pesan pertama kontak lama yang belum punya sumber lead"
            >
              <RefreshCw className={`h-4 w-4 ${rescan.isPending ? 'animate-spin' : ''}`} /> Pindai kontak lama
            </button>
            <button onClick={() => setEditing('new')} className="gradient-btn px-4 py-2 text-sm">
              <Plus className="h-4 w-4" /> Sumber lead
            </button>
          </div>
        </div>
        <p className="mt-3 flex max-w-3xl items-start gap-1.5 text-sm text-gray-500">
          <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-400" />
          Pasang link di iklan, bio, atau postingan. Saat pelanggan mengirim pesan yang memuat kata kunci, kontaknya otomatis ditandai berasal dari sumber tersebut. Sumber pertama yang terbaca tidak ditimpa.
        </p>
      </div>

      <div className="space-y-4 px-4 py-5 sm:px-6">
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { label: 'Total lead terbaca', value: totals.total },
            { label: 'Lead 30 hari terakhir', value: totals.last30 },
            { label: 'Closing (deal menang)', value: totals.won },
          ].map(k => (
            <div key={k.label} className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="text-xs text-gray-500">{k.label}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-gray-900">{k.value.toLocaleString('id-ID')}</p>
            </div>
          ))}
        </div>

        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-gray-100 text-left text-gray-900">
                <th className="px-4 py-3 font-semibold">Sumber</th>
                <th className="px-4 py-3 font-semibold">Kata kunci</th>
                <th className="px-4 py-3 font-semibold">Link</th>
                <th className="px-4 py-3 text-right font-semibold">Lead</th>
                <th className="px-4 py-3 text-right font-semibold">30 hari</th>
                <th className="px-4 py-3 text-right font-semibold">Closing</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={7} className="py-12"><Spinner className="mx-auto h-6 w-6 text-primary" /></td></tr>
              ) : !sources.length ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-gray-500">
                    <Link2 className="mx-auto mb-2 h-6 w-6 text-gray-300" />
                    Belum ada sumber lead. Buat satu untuk tiap iklan atau kanal promosi, mis. &quot;Instagram Ads&quot; dengan kata kunci IG-ADS.
                  </td>
                </tr>
              ) : sources.map(s => {
                const link = leadLink(s);
                return (
                  <tr key={s.id} className={`border-t border-gray-100 ${s.isActive ? '' : 'opacity-50'}`}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                        <span className="font-medium text-gray-900">{s.name}</span>
                        {!s.isActive && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500">nonaktif</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3"><code className="rounded bg-gray-100 px-1.5 py-0.5 text-xs">{s.keyword}</code></td>
                    <td className="px-4 py-3">
                      {link ? (
                        <div className="flex items-center gap-1">
                          <span className="max-w-[220px] truncate text-xs text-gray-500" title={link}>{link}</span>
                          <button onClick={() => copy(link)} className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-primary" title="Salin link"><Copy className="h-3.5 w-3.5" /></button>
                          <a href={link} target="_blank" rel="noreferrer" className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-primary" title="Buka link"><ExternalLink className="h-3.5 w-3.5" /></a>
                        </div>
                      ) : (
                        <button onClick={() => copy(s.message)} className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-primary" title="Isi nomor WA untuk membuat link; sementara salin teks pesannya">
                          <Copy className="h-3.5 w-3.5" /> Salin teks pesan
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-medium">{s.stats.total}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-600">{s.stats.last30Days}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-600">{s.stats.won}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => toggle.mutate(s)}
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${s.isActive ? 'bg-success' : 'bg-gray-300'}`}
                          title={s.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                        >
                          <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${s.isActive ? 'translate-x-[18px]' : 'translate-x-1'}`} />
                        </button>
                        <button onClick={() => setEditing(s)} className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-primary" title="Edit"><Edit2 className="h-4 w-4" /></button>
                        <button
                          onClick={() => { if (window.confirm(`Hapus sumber "${s.name}"? Kontak tetap ada, hanya tanda sumbernya yang dilepas.`)) remove.mutate(s.id); }}
                          className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-danger"
                          title="Hapus"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {editing && <LeadSourceModal initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
