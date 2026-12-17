import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Coins, Save, Loader2, Zap, Scale, Power, SlidersHorizontal, Info } from 'lucide-react';
import toast from 'react-hot-toast';
import type { AgentEditor } from './useAgentEditor';
import { aiAgentService } from '../../services/index';
import { Spinner } from '../../components/ui/index';
import { LoadError } from './ui';
import type { AiTokenSaverConfig, AiTokenSaverMode } from '../../types';

type PresetValues = Omit<AiTokenSaverConfig, 'mode' | 'backgroundModel'>;

/** Sama dengan TOKEN_SAVER_PRESETS di backend. */
const PRESETS: Record<Exclude<AiTokenSaverMode, 'CUSTOM'>, PresetValues> = {
  OFF: { cacheOptimize: false, mediaOnlyRelevant: false, historyMessages: 40, maxKnowledge: 8, maxStyleExamples: 10 },
  BALANCED: { cacheOptimize: true, mediaOnlyRelevant: true, historyMessages: 15, maxKnowledge: 6, maxStyleExamples: 3 },
  MAX: { cacheOptimize: true, mediaOnlyRelevant: true, historyMessages: 8, maxKnowledge: 4, maxStyleExamples: 1 },
};

const MODES: { id: AiTokenSaverMode; label: string; icon: typeof Coins; desc: string; saving: string }[] = [
  { id: 'OFF', label: 'Mati', icon: Power, desc: 'Perilaku lama, tanpa penghematan.', saving: '0%' },
  { id: 'BALANCED', label: 'Seimbang', icon: Scale, desc: 'Disarankan. Hemat tanpa mengurangi kualitas jawaban secara berarti.', saving: '± 40–60%' },
  { id: 'MAX', label: 'Maksimal', icon: Zap, desc: 'Paling hemat. AI bisa lupa detail obrolan yang sudah lama.', saving: '± 55–75%' },
  { id: 'CUSTOM', label: 'Custom', icon: SlidersHorizontal, desc: 'Atur sendiri setiap opsi.', saving: 'tergantung' },
];

const NUM_CLS = 'w-20 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 focus:border-primary/40 focus:outline-none focus:ring-1 focus:ring-primary/20 disabled:bg-gray-50 disabled:text-gray-500';
const fmt = (n: number) => n.toLocaleString('id-ID');

/** Hemat Token: pengaturan penghematan prompt per agent. */
export default function TokenSaverTab({ ed }: { ed: AgentEditor }) {
  const agentId = ed.agent?.id;
  const provider = ed.agent?.provider;
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['ai-token-saver', agentId],
    queryFn: () => aiAgentService.getTokenSaver(agentId as string),
    enabled: !!agentId,
  });
  const { data: models } = useQuery({
    queryKey: ['ai-models', provider, agentId],
    queryFn: () => aiAgentService.models(provider!, undefined, agentId),
    enabled: !!agentId && !!provider,
    staleTime: 5 * 60_000,
  });
  const [form, setForm] = useState<AiTokenSaverConfig | null>(null);
  useEffect(() => { if (data) setForm(data.config); }, [data]);

  const save = useMutation({
    mutationFn: (cfg: AiTokenSaverConfig) => aiAgentService.saveTokenSaver(agentId as string, cfg),
    onSuccess: res => {
      setForm(res.config);
      qc.setQueryData(['ai-token-saver', agentId], res);
      toast.success('Pengaturan hemat token disimpan');
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal menyimpan pengaturan'),
  });

  if (!agentId) {
    return (
      <section className="glass-card rounded-2xl p-6 text-sm text-gray-500">
        Simpan agent terlebih dahulu, lalu atur hemat token di sini.
      </section>
    );
  }
  if (isError) return <LoadError error={error} onRetry={() => refetch()} what="pengaturan hemat token" />;
  if (isLoading || !form || !data) {
    return <section className="glass-card rounded-2xl p-6"><Spinner className="mx-auto h-6 w-6 text-primary" /></section>;
  }

  const custom = form.mode === 'CUSTOM';
  const dirty = JSON.stringify(form) !== JSON.stringify(data.config);
  const pickMode = (mode: AiTokenSaverMode) =>
    setForm(f => (f ? { ...f, mode, ...(mode === 'CUSTOM' ? {} : PRESETS[mode]) } : f));
  const set = <K extends keyof AiTokenSaverConfig>(k: K, v: AiTokenSaverConfig[K]) => setForm(f => (f ? { ...f, [k]: v } : f));
  const num = (k: 'historyMessages' | 'maxKnowledge' | 'maxStyleExamples', min: number, max: number) => (
    <input
      type="number"
      min={min}
      max={max}
      className={NUM_CLS}
      value={form[k]}
      disabled={!custom}
      onChange={e => set(k, Math.min(max, Math.max(min, Number(e.target.value) || min)))}
    />
  );

  const s = data.stats;
  const cachedPct = s.avgInputTokens ? Math.round((s.avgCachedTokens / s.avgInputTokens) * 100) : 0;

  return (
    <section className="glass-card rounded-2xl p-6">
      <div className="mb-5 flex items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <Coins className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-gray-900">Hemat token</h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Kurangi token yang dikirim ke AI setiap kali membalas. Hampir semua biaya berasal dari input
            (instruksi, knowledge, riwayat chat) yang dikirim ulang di setiap balasan.
          </p>
        </div>
      </div>

      {/* Pemakaian nyata 7 hari terakhir */}
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Balasan (7 hari)" value={fmt(s.calls)} />
        <Stat label="Token input / balasan" value={s.calls ? fmt(s.avgInputTokens) : '–'} />
        <Stat label="Kena cache (lebih murah)" value={s.calls ? `${cachedPct}%` : '–'} hint={s.calls ? `${fmt(s.avgCachedTokens)} token` : undefined} />
        <Stat label="Estimasi biaya (7 hari)" value={`$${s.costUsd.toFixed(4)}`} />
      </div>

      <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-2">
        {MODES.map(m => {
          const active = form.mode === m.id;
          const Icon = m.icon;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => pickMode(m.id)}
              className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${
                active ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-gray-200 bg-white hover:border-primary/40'
              }`}
            >
              <Icon className={`mt-0.5 h-5 w-5 flex-shrink-0 ${active ? 'text-primary' : 'text-gray-400'}`} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-gray-900">{m.label}</span>
                  <span className="text-xs font-medium text-emerald-600">hemat {m.saving}</span>
                </div>
                <p className="mt-0.5 text-xs text-gray-500">{m.desc}</p>
              </div>
            </button>
          );
        })}
      </div>

      <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
        <Row title="Optimasi cache provider" desc="Bagian prompt yang tetap ditaruh paling depan agar provider memberi diskon cache. Tidak mengubah isi jawaban.">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={form.cacheOptimize} disabled={!custom} onChange={e => set('cacheOptimize', e.target.checked)} />
        </Row>
        <Row title="Katalog media hanya jika relevan" desc="Daftar media dikirim hanya kalau kata kunci media cocok dengan pesan pelanggan.">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={form.mediaOnlyRelevant} disabled={!custom} onChange={e => set('mediaOnlyRelevant', e.target.checked)} />
        </Row>
        <Row title="Riwayat chat yang dikirim" desc="Jumlah pesan terakhir. Data pelanggan (nama, usia, kota) tetap diingat walau riwayat dipangkas.">
          <span className="flex items-center gap-2 text-sm text-gray-600">{num('historyMessages', 4, 40)} pesan</span>
        </Row>
        <Row title="Knowledge maksimal" desc="Jumlah entri knowledge hasil pencarian yang dikirim. Dokumen utama tetap dikirim utuh.">
          <span className="flex items-center gap-2 text-sm text-gray-600">{num('maxKnowledge', 1, 8)} entri</span>
        </Row>
        <Row title="Contoh gaya admin" desc="Batas contoh balasan admin (tidak melebihi pengaturan di tab gaya). 0 = tanpa contoh.">
          <span className="flex items-center gap-2 text-sm text-gray-600">{num('maxStyleExamples', 0, 10)} contoh</span>
        </Row>
        <Row title="Model untuk tugas latar" desc="Dipakai analisis CRM pipeline (dijalankan di setiap pesan masuk). Pilih model yang lebih murah dari provider yang sama.">
          <select
            className="max-w-[220px] rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 focus:border-primary/40 focus:outline-none"
            value={form.backgroundModel ?? ''}
            onChange={e => set('backgroundModel', e.target.value || null)}
          >
            <option value="">Sama dengan model agent ({ed.agent?.model})</option>
            {form.backgroundModel && !(models ?? []).includes(form.backgroundModel) && (
              <option value={form.backgroundModel}>{form.backgroundModel}</option>
            )}
            {(models ?? []).filter(m => m !== ed.agent?.model).map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </Row>
      </div>

      <p className="mt-3 flex items-start gap-1.5 text-xs text-gray-500">
        <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
        {custom
          ? 'Mode Custom: semua opsi bisa diubah.'
          : 'Nilai di atas mengikuti preset. Pilih Custom untuk mengubah satu per satu.'}{' '}
        Uji hasilnya lewat tombol Uji Agent sebelum dipakai di chat asli. Persentase hemat adalah perkiraan.
      </p>

      <div className="mt-5 flex justify-end">
        <button
          type="button"
          onClick={() => save.mutate(form)}
          disabled={!dirty || save.isPending}
          className="gradient-btn px-5 py-2 text-sm disabled:opacity-50"
        >
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Simpan pengaturan
        </button>
      </div>
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-4 py-3">
      <p className="text-[11px] font-medium text-gray-500">{label}</p>
      <p className="mt-0.5 text-lg font-semibold text-gray-900">{value}</p>
      {hint && <p className="text-[11px] text-gray-400">{hint}</p>}
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-gray-800">{title}</p>
        <p className="text-xs text-gray-500">{desc}</p>
      </div>
      {children}
    </div>
  );
}
