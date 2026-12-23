import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { broadcastApi, NewTemplate, errMsg } from './api';
import HeaderImageInput from './HeaderImageInput';

const INPUT = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal focus:border-primary/50 focus:outline-none focus:ring-1 focus:ring-primary/20';
const LABEL = 'block text-xs font-medium text-gray-600';

/** Ajukan template WhatsApp resmi ke Meta. Bisa dipakai setelah disetujui. */
export default function TemplateCreator({ channelId, onClose }: { channelId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [category, setCategory] = useState<NewTemplate['category']>('MARKETING');
  const [body, setBody] = useState('');
  const [footer, setFooter] = useState('Balas STOP untuk berhenti berlangganan');
  const [examples, setExamples] = useState<string[]>([]);
  const [headerImageUrl, setHeaderImageUrl] = useState<string | null>(null);
  const vars = [...new Set(body.match(/\{\{\s*\w+\s*\}\}/g) ?? [])];

  const create = useMutation({
    mutationFn: () => broadcastApi.createTemplate({
      channelId, name, category, language: 'id', body, footer, headerImageUrl: headerImageUrl ?? undefined, examples: vars.map((_, i) => examples[i] ?? ''),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['wa-templates', channelId] });
      toast.success('Template diajukan, menunggu peninjauan Meta');
      onClose();
    },
    onError: e => toast.error(errMsg(e)),
  });

  return (
    <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={LABEL}>Nama template
          <input value={name} onChange={e => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))} placeholder="info_program" className={INPUT} />
        </label>
        <label className={LABEL}>Kategori
          <select value={category} onChange={e => setCategory(e.target.value as NewTemplate['category'])} className={INPUT}>
            <option value="MARKETING">Marketing (promo)</option>
            <option value="UTILITY">Utility (info transaksi)</option>
          </select>
        </label>
      </div>
      <HeaderImageInput value={headerImageUrl} onChange={setHeaderImageUrl}
        hint={headerImageUrl ? 'Gambar header template' : 'Tambah gambar header (opsional, JPG/PNG)'} />
      <label className={LABEL}>Isi pesan (bahasa Indonesia)
        <textarea value={body} onChange={e => setBody(e.target.value)} rows={4} maxLength={1024}
          placeholder="Halo {{1}}, kami punya info terbaru untuk kamu." className={INPUT} />
        <span className="font-normal text-gray-400">Variabel: {'{{1}}'}, {'{{2}}'}, dan seterusnya; tidak boleh di awal atau akhir teks.</span>
      </label>
      {vars.map((v, i) => (
        <label key={v} className={LABEL}>Contoh isi {v}
          <input value={examples[i] ?? ''} placeholder="Budi"
            onChange={e => setExamples(x => vars.map((_, j) => (j === i ? e.target.value : x[j] ?? '')))} className={INPUT} />
        </label>
      ))}
      <label className={LABEL}>Footer (opsional)
        <input value={footer} onChange={e => setFooter(e.target.value)} maxLength={60} className={INPUT} />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700">Batal</button>
        <button type="button" onClick={() => create.mutate()} disabled={!name || !body.trim() || create.isPending}
          className="flex items-center gap-2 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
          {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Ajukan ke Meta
        </button>
      </div>
    </div>
  );
}
