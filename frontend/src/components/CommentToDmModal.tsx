import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { XCircle, Loader2, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { channelService } from '../services/index';
import { Channel } from '../types';

type MatchMode = 'word' | 'contains' | 'exact';

interface Rule {
  id: string;
  name: string;
  keywords: string[];
  matchMode: MatchMode;
  posts: string[];
  dmMessage: string;
  publicReply: string;
  isActive: boolean;
}

interface Props {
  channel: Channel;
  onClose: () => void;
}

const newRule = (n: number): Rule => ({
  id: `rule-${Date.now()}`,
  name: `Aturan ${n}`,
  keywords: ['mau'],
  matchMode: 'word',
  posts: [],
  dmMessage: 'Halo {nama}! Terima kasih sudah komentar 🙏 Ini info lengkapnya ya kak...',
  publicReply: 'Sudah kami kirim via DM ya kak 🙏',
  isActive: true,
});

const splitList = (v: string) => v.split(/[,\n]/).map(x => x.trim()).filter(Boolean);

const INPUT = 'w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary';

/** Pengaturan "Komentar ke DM" untuk kanal Instagram (disimpan di channel.metadata.commentToDm). */
export default function CommentToDmModal({ channel, onClose }: Props) {
  const saved = (channel.metadata?.commentToDm ?? {}) as { enabled?: boolean; rules?: Rule[] };
  const [enabled, setEnabled] = useState(saved.enabled !== false);
  const [rules, setRules] = useState<Rule[]>(saved.rules?.length ? saved.rules : [newRule(1)]);
  // Teks mentah per aturan supaya koma bisa diketik dengan bebas.
  const [kwText, setKwText] = useState<Record<string, string>>(() =>
    Object.fromEntries((saved.rules?.length ? saved.rules : rules).map(r => [r.id, r.keywords.join(', ')])),
  );
  const [postText, setPostText] = useState<Record<string, string>>(() =>
    Object.fromEntries((saved.rules?.length ? saved.rules : rules).map(r => [r.id, r.posts.join('\n')])),
  );
  const qc = useQueryClient();

  const update = (id: string, patch: Partial<Rule>) => setRules(rs => rs.map(r => (r.id === id ? { ...r, ...patch } : r)));

  const save = useMutation({
    mutationFn: () => {
      const clean = rules.map(r => ({ ...r, keywords: splitList(kwText[r.id] ?? '').map(k => k.toLowerCase()), posts: splitList(postText[r.id] ?? '') }));
      const bad = clean.find(r => r.isActive && (!r.keywords.length || !r.dmMessage.trim()));
      if (bad) throw new Error(`"${bad.name}": isi kata kunci dan pesan DM`);
      return channelService.update(channel.id, { metadata: { commentToDm: { enabled, rules: clean } } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['channels'] });
      toast.success('Aturan Komentar ke DM disimpan');
      onClose();
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || err?.message || 'Gagal menyimpan'),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="glass-modal w-full max-w-2xl max-h-[90vh] overflow-y-auto scrollbar-thin relative animate-slide-up bg-white" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100">
          <div>
            <h3 className="text-lg font-semibold text-gray-900">Komentar ke DM</h3>
            <p className="text-xs text-gray-500">{channel.name}: komentar yang cocok kata kunci otomatis dibalas lewat DM.</p>
          </div>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600"><XCircle className="w-5 h-5" /></button>
        </div>

        <div className="px-6 py-5 space-y-5">
          <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
            <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
            Aktifkan Komentar ke DM untuk kanal ini
          </label>

          {rules.map((r, i) => (
            <div key={r.id} className="rounded-xl border border-gray-200 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <input className={INPUT} value={r.name} onChange={e => update(r.id, { name: e.target.value })} />
                <label className="flex items-center gap-1.5 text-xs text-gray-600 whitespace-nowrap">
                  <input type="checkbox" checked={r.isActive} onChange={e => update(r.id, { isActive: e.target.checked })} />
                  Aktif
                </label>
                <button
                  type="button"
                  onClick={() => setRules(rs => rs.filter(x => x.id !== r.id))}
                  className="p-2 text-gray-400 hover:text-red-500"
                  title="Hapus aturan"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="text-xs font-medium text-gray-600 block mb-1">Kata kunci (pisahkan dengan koma)</label>
                  <input className={INPUT} placeholder="mau, harga, info" value={kwText[r.id] ?? ''} onChange={e => setKwText(t => ({ ...t, [r.id]: e.target.value }))} />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 block mb-1">Cocokkan</label>
                  <select className={INPUT} value={r.matchMode} onChange={e => update(r.id, { matchMode: e.target.value as MatchMode })}>
                    <option value="word">Per kata (disarankan)</option>
                    <option value="contains">Mengandung</option>
                    <option value="exact">Persis sama</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Pesan DM</label>
                <textarea className={INPUT} rows={3} value={r.dmMessage} onChange={e => update(r.id, { dmMessage: e.target.value })} />
                <p className="text-[11px] text-gray-400 mt-1">Pakai {'{nama}'} atau {'{username}'}. Kirim teks saja; Instagram bisa menolak tombol/lampiran untuk yang belum follow.</p>
              </div>

              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Balasan publik di komentar (opsional)</label>
                <input className={INPUT} value={r.publicReply} onChange={e => update(r.id, { publicReply: e.target.value })} placeholder="Kosongkan kalau tidak perlu" />
              </div>

              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Hanya untuk post tertentu (opsional)</label>
                <textarea
                  className={INPUT}
                  rows={2}
                  placeholder={'Kosongkan = semua post. Atau tempel link post, satu per baris\nhttps://www.instagram.com/p/ABC123/'}
                  value={postText[r.id] ?? ''}
                  onChange={e => setPostText(t => ({ ...t, [r.id]: e.target.value }))}
                />
              </div>
              {i === 0 && rules.length > 1 && <p className="text-[11px] text-gray-400">Aturan dicek dari atas; yang pertama cocok yang dipakai.</p>}
            </div>
          ))}

          <button
            type="button"
            onClick={() => {
              const r = newRule(rules.length + 1);
              setRules(rs => [...rs, r]);
              setKwText(t => ({ ...t, [r.id]: r.keywords.join(', ') }));
            }}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary"
          >
            <Plus className="w-4 h-4" /> Tambah aturan
          </button>

          <p className="text-xs text-gray-400">
            Batas Instagram: 1 DM per komentar, maksimal 7 hari setelah komentar dibuat. Percakapan lanjut di Inbox setelah orangnya membalas DM.
          </p>
        </div>

        <div className="flex justify-end gap-2 px-6 py-4 border-t border-gray-100">
          <button onClick={onClose} className="rounded-xl px-4 py-2 text-sm text-gray-600 hover:bg-gray-50">Batal</button>
          <button
            onClick={() => save.mutate()}
            disabled={save.isPending}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {save.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
            Simpan
          </button>
        </div>
      </div>
    </div>
  );
}
