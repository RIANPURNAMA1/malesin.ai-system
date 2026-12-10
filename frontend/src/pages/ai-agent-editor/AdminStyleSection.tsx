import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Users, Sparkles, Save, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { aiAgentService } from '../../services/index';
import { Spinner } from '../../components/ui/index';
import type { AiStyleConfig } from '../../types';

const inputCls = 'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

/** Meniru gaya admin manusia: contoh balasan admin di prompt (A) + profil gaya (B). */
export default function AdminStyleSection({ agentId }: { agentId: string }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['ai-style', agentId], queryFn: () => aiAgentService.getStyle(agentId) });
  const [form, setForm] = useState<AiStyleConfig | null>(null);

  useEffect(() => { if (data) setForm(data.config); }, [data]);

  const save = useMutation({
    mutationFn: (cfg: Partial<AiStyleConfig>) => aiAgentService.saveStyle(agentId, cfg),
    onSuccess: cfg => {
      setForm(cfg);
      qc.invalidateQueries({ queryKey: ['ai-style', agentId] });
      toast.success('Pengaturan gaya admin disimpan');
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal menyimpan'),
  });
  const analyze = useMutation({
    mutationFn: () => aiAgentService.analyzeStyle(agentId),
    onSuccess: res => {
      setForm(f => (f ? { ...f, profile: res.profile } : f));
      toast.success(`Profil gaya disusun dari ${res.sampleCount} balasan admin. Tinjau lalu simpan.`);
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal menganalisis gaya admin'),
  });

  if (isLoading || !form || !data) {
    return <section className="glass-card rounded-2xl p-6"><Spinner className="mx-auto h-6 w-6 text-primary" /></section>;
  }
  const saved = data.config;
  const dirty = form.profile !== saved.profile || form.useAdminExamples !== saved.useAdminExamples || form.maxExamples !== saved.maxExamples;
  const busy = save.isPending || analyze.isPending;

  return (
    <section className="glass-card rounded-2xl p-6">
      <div className="mb-4 flex items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <Users className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-gray-900">Tiru gaya admin</h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            AI meniru cara admin manusia membalas: sapaan, panjang pesan, emoji, dan nada. Bahannya {data.sampleCount} balasan admin dari
            bagian <b>Belajar dari balasan admin</b> di bawah. Balasan yang di-<b>Abaikan</b> tidak dipakai. Fakta (harga, jadwal) tetap diambil dari Basis pengetahuan.
          </p>
        </div>
      </div>

      {/* A. Contoh balasan */}
      <div className="rounded-xl border border-gray-200 bg-white p-4">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
            checked={form.useAdminExamples}
            onChange={e => setForm({ ...form, useAdminExamples: e.target.checked })}
          />
          <span>
            <span className="block text-sm font-medium text-gray-800">Sertakan contoh balasan admin saat AI membalas</span>
            <span className="block text-xs text-gray-500">
              Tiap balasan, AI melihat beberapa jawaban admin untuk pertanyaan yang paling mirip. Menambah sekitar 300–1.500 token per balasan.
            </span>
          </span>
        </label>
        {form.useAdminExamples && (
          <div className="mt-3 flex items-center gap-2 pl-7 text-sm text-gray-600">
            Jumlah contoh
            <select
              className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-sm"
              value={form.maxExamples}
              onChange={e => setForm({ ...form, maxExamples: Number(e.target.value) })}
            >
              {[2, 3, 4, 5, 6, 8].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        )}
        {!data.sampleCount && (
          <p className="mt-3 pl-7 text-xs text-amber-600">Belum ada balasan admin yang tercatat. Contoh akan dipakai otomatis setelah admin membalas chat.</p>
        )}
      </div>

      {/* B. Profil gaya */}
      <div className="mt-4 rounded-xl border border-gray-200 bg-white p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium text-gray-800">Profil gaya admin</p>
            <p className="text-xs text-gray-500">
              {saved.profileUpdatedAt
                ? `Terakhir disimpan ${new Date(saved.profileUpdatedAt).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                : 'Ringkasan gaya admin yang selalu diikuti AI. Kosongkan untuk tidak memakai.'}
            </p>
          </div>
          <button
            type="button"
            disabled={busy || data.sampleCount < 5}
            title={data.sampleCount < 5 ? 'Butuh minimal 5 balasan admin' : undefined}
            onClick={() => analyze.mutate()}
            className="flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
          >
            {analyze.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Pelajari gaya admin
          </button>
        </div>
        <textarea
          className={inputCls}
          rows={8}
          value={form.profile}
          placeholder={'- Panggil pelanggan "Kak"\n- 1–2 kalimat per pesan, santai\n- Tutup dengan emoji 🙏'}
          onChange={e => setForm({ ...form, profile: e.target.value })}
        />
        {form.profile !== saved.profile && form.profile && (
          <p className="mt-1 text-xs text-amber-600">Belum disimpan. Periksa dan rapikan dulu, lalu klik Simpan.</p>
        )}
      </div>

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          disabled={!dirty || busy}
          onClick={() => save.mutate(form)}
          className="flex items-center gap-1 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary/90 disabled:opacity-50"
        >
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Simpan
        </button>
      </div>
    </section>
  );
}
