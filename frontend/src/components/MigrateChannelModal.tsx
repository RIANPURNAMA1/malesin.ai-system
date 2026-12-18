import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Loader2, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { channelService } from '../services/index';
import { Channel } from '../types';

interface Props {
  source: Channel;
  targets: Channel[];
  onClose: () => void;
}

/** Pindahkan chat, kontak, dan riwayat dari kanal WhatsApp lama ke WhatsApp Business supaya tidak hilang. */
export default function MigrateChannelModal({ source, targets, onClose }: Props) {
  const qc = useQueryClient();
  const [targetId, setTargetId] = useState(targets[0]?.id ?? '');
  const [copySettings, setCopySettings] = useState(true);
  const [deleteSource, setDeleteSource] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const { data: preview, isFetching, error } = useQuery({
    queryKey: ['migrate-preview', source.id, targetId],
    queryFn: () => channelService.migrateData(source.id, { targetChannelId: targetId, dryRun: true }),
    enabled: !!targetId,
    retry: false,
  });

  const run = useMutation({
    mutationFn: () => channelService.migrateData(source.id, { targetChannelId: targetId, copySettings, deleteSource }),
    onSuccess: r => {
      ['channels', 'conversations', 'contacts', 'conv-manage', 'conv-stats', 'analytics'].forEach(k => qc.invalidateQueries({ queryKey: [k] }));
      toast.success(`${r.conversations} percakapan dan ${r.messages} pesan dipindahkan${r.sourceDeleted ? '; kanal lama dihapus' : ''}`, { duration: 7000 });
      onClose();
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal memindahkan data'),
  });

  const target = targets.find(t => t.id === targetId);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-gray-100 px-6 py-5">
          <h3 className="text-lg font-semibold text-gray-900">Pindahkan data kanal</h3>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600"><XCircle className="h-5 w-5" /></button>
        </div>

        <div className="space-y-4 px-6 py-5">
          <div className="flex items-center gap-3 rounded-xl bg-gray-50 p-3 text-sm">
            <span className="min-w-0 flex-1 truncate font-medium text-gray-800">{source.name}</span>
            <ArrowRight className="h-4 w-4 flex-shrink-0 text-gray-400" />
            {targets.length > 1 ? (
              <select value={targetId} onChange={e => setTargetId(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm">
                {targets.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            ) : (
              <span className="min-w-0 flex-1 truncate font-medium text-gray-800">{target?.name}</span>
            )}
          </div>

          {!targets.length && <p className="text-sm text-amber-700">Belum ada kanal WhatsApp Business. Hubungkan dulu nomornya, lalu pindahkan datanya.</p>}

          {isFetching && <div className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Menghitung data...</div>}
          {error && <p className="text-sm text-red-600">{(error as any)?.response?.data?.message || 'Gagal menghitung data'}</p>}
          {preview && !isFetching && (
            <div className="grid grid-cols-2 gap-2 text-sm">
              {([
                ['Percakapan', preview.conversations],
                ['Pesan', preview.messages],
                ['Kontak', preview.contacts],
                ['Riwayat broadcast', preview.broadcasts],
              ] as const).map(([k, v]) => (
                <div key={k} className="rounded-lg border border-gray-100 px-3 py-2"><p className="text-xs text-gray-400">{k}</p><p className="font-semibold text-gray-800">{v.toLocaleString('id-ID')}</p></div>
              ))}
              {preview.merged > 0 && (
                <p className="col-span-2 text-xs text-gray-500">{preview.merged} percakapan digabung dengan percakapan pelanggan yang sama di kanal tujuan; sisanya dipindah apa adanya.</p>
              )}
            </div>
          )}

          <div className="space-y-2 rounded-xl border border-gray-100 p-3 text-sm">
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={copySettings} onChange={e => setCopySettings(e.target.checked)} />
              <span>Salin pengaturan kanal (AI Agent, routing agen, perilaku balasan)</span></label>
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={deleteSource} onChange={e => setDeleteSource(e.target.checked)} />
              <span>Hapus kanal lama setelah data dipindah <span className="text-gray-400">(sesi WhatsApp Unofficial akan logout)</span></span></label>
          </div>

          <p className="text-xs leading-relaxed text-gray-400">
            Kontak, deal, pipeline, dan sumber lead tidak berubah, jadi Analytics tetap utuh. Pesan baru dari pelanggan yang sama akan melanjutkan percakapan yang dipindahkan. Kontak yang hanya dikenal lewat ID perangkat (tanpa nomor HP) bisa muncul sebagai percakapan baru.
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-100 px-6 py-4">
          <button onClick={onClose} className="rounded-xl px-4 py-2 text-sm text-gray-600 hover:bg-gray-50">Batal</button>
          <button
            onClick={() => run.mutate()}
            disabled={!targetId || !preview || run.isPending || isFetching}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {run.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Pindahkan data
          </button>
        </div>
      </div>
    </div>
  );
}
