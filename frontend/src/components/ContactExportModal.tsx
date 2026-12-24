import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, Loader2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { contactService, ContactFilter } from '../services/index';

type GroupBy = 'channel' | 'lead';
const nf = (n: number) => n.toLocaleString('id-ID');

async function errorText(e: unknown) {
  // Respons bertipe blob: pesan error dari server perlu dibaca dulu sebagai teks.
  const body = (e as { response?: { data?: unknown } })?.response?.data;
  try { return (JSON.parse(body instanceof Blob ? await body.text() : '') as { message?: string }).message || 'Gagal mendownload kontak'; } catch { return 'Gagal mendownload kontak'; }
}

/** Download kontak sebagai Excel, satu sheet per sumber yang dicentang. */
export default function ContactExportModal({ filter, filterLabel, onClose }: { filter: ContactFilter; filterLabel: string; onClose: () => void }) {
  const [groupBy, setGroupBy] = useState<GroupBy>('channel');
  /** Sumber yang tidak ikut didownload; kosong = semua ikut. */
  const [off, setOff] = useState<Set<string>>(new Set());
  const { data, isLoading, isError } = useQuery({ queryKey: ['contact-export', filter], queryFn: () => contactService.exportSummary(filter), staleTime: 0 });
  const groups = data?.[groupBy] ?? [];
  const chosen = groups.filter(g => !off.has(g.key));
  const total = chosen.reduce((n, g) => n + g.count, 0);

  const download = useMutation({
    mutationFn: () => contactService.exportXlsx({ ...filter, groupBy, keys: chosen.map(g => g.key).join(',') }),
    onSuccess: blob => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const d = new Date();
      a.href = url;
      a.download = `kontak-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success(`${nf(total)} kontak didownload`);
      onClose();
    },
    onError: async e => { toast.error(await errorText(e)); },
  });
  const toggle = (key: string) => setOff(s => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Download kontak" className="flex max-h-[90vh] w-full max-w-md flex-col rounded-lg bg-white shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <h3 className="text-base font-semibold text-gray-900">Download kontak</h3>
          <button onClick={onClose} aria-label="Tutup" className="rounded-md p-1 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 text-sm">
          <div>
            <p className="mb-2 font-medium text-gray-700">Kelompokkan berdasarkan</p>
            <div className="flex rounded-lg border border-gray-300 p-0.5" role="group">
              {([['channel', 'Sumber'], ['lead', 'Sumber lead']] as const).map(([v, label]) => (
                <button key={v} aria-pressed={groupBy === v} onClick={() => { setGroupBy(v); setOff(new Set()); }}
                  className={`flex-1 rounded-md px-3 py-1.5 transition ${groupBy === v ? 'bg-primary/10 font-medium text-primary' : 'text-gray-600 hover:text-gray-900'}`}>{label}</button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="font-medium text-gray-700">Pilih sumber</p>
              {groups.length > 1 && (
                <button onClick={() => setOff(chosen.length === groups.length ? new Set(groups.map(g => g.key)) : new Set())} className="text-xs text-primary hover:underline">
                  {chosen.length === groups.length ? 'Kosongkan' : 'Pilih semua'}
                </button>
              )}
            </div>
            {isLoading ? <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-primary" />
              : isError ? <p className="text-red-600">Gagal memuat daftar sumber. Tutup lalu coba lagi.</p>
                : !groups.length ? <p className="text-gray-500">Tidak ada kontak yang cocok dengan filter ini.</p> : (
                  <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
                    {groups.map(g => (
                      <li key={g.key}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-gray-50">
                          <input type="checkbox" checked={!off.has(g.key)} onChange={() => toggle(g.key)} className="h-4 w-4 accent-primary" />
                          <span className="min-w-0 flex-1 truncate text-gray-800">{g.name}</span>
                          <span className="tabular-nums text-gray-500">{nf(g.count)}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
          </div>
          <p className="text-xs text-gray-500">
            File Excel (.xlsx), satu sheet per sumber.{filterLabel && ` Mengikuti filter tabel: ${filterLabel}.`}
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-gray-200 px-5 py-4">
          <button onClick={onClose} className="h-10 rounded-md border border-gray-200 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50">Batal</button>
          <button disabled={!total || download.isPending} onClick={() => download.mutate()}
            className="flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white disabled:opacity-50">
            {download.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}Download {total ? `${nf(total)} kontak` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}
