import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Clock, Save, Loader2, Moon } from 'lucide-react';
import toast from 'react-hot-toast';
import type { AgentEditor } from './useAgentEditor';
import { aiAgentService } from '../../services/index';
import { Spinner } from '../../components/ui/index';
import { LoadError } from './ui';
import type { AiScheduleConfig, AiScheduleDay } from '../../types';

const DAY_LABEL = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
/** Urutan tampilan Senin → Minggu (index = days[]). */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const TIMEZONES = [
  { id: 'Asia/Jakarta', label: 'WIB (Jakarta)' },
  { id: 'Asia/Makassar', label: 'WITA (Makassar)' },
  { id: 'Asia/Jayapura', label: 'WIT (Jayapura)' },
];
const TIME_CLS = 'rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 focus:border-primary/40 focus:outline-none focus:ring-1 focus:ring-primary/20 disabled:bg-gray-50 disabled:text-gray-400';

const every = (start: string, end: string, active: (i: number) => boolean = () => true): AiScheduleDay[] =>
  Array.from({ length: 7 }, (_, i) => ({ active: active(i), start, end }));

const PRESETS: { label: string; days: AiScheduleDay[] }[] = [
  { label: 'Shift malam (17:00–08:00 tiap hari)', days: every('17:00', '08:00') },
  { label: 'Jam kantor (Sen–Jum 08:00–17:00)', days: every('08:00', '17:00', i => i >= 1 && i <= 5) },
  { label: '24 jam', days: every('00:00', '00:00') },
];

function describe(d: AiScheduleDay) {
  if (!d.active) return 'Libur, AI tidak membalas';
  if (d.start === d.end) return 'Aktif 24 jam';
  return d.end < d.start ? 'Lewat tengah malam, berlanjut ke hari berikutnya' : '';
}

/** Jadwal kerja AI agent: di luar jam ini AI diam dan chat ditangani admin manusia. */
export default function ScheduleTab({ ed }: { ed: AgentEditor }) {
  const agentId = ed.agent?.id;
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['ai-schedule', agentId],
    queryFn: () => aiAgentService.getSchedule(agentId as string),
    enabled: !!agentId,
  });
  const [form, setForm] = useState<AiScheduleConfig | null>(null);
  useEffect(() => { if (data) setForm(data.config); }, [data]);

  const save = useMutation({
    mutationFn: (cfg: AiScheduleConfig) => aiAgentService.saveSchedule(agentId as string, cfg),
    onSuccess: res => {
      setForm(res.config);
      qc.setQueryData(['ai-schedule', agentId], res);
      toast.success('Jadwal kerja disimpan');
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal menyimpan jadwal'),
  });

  if (!agentId) {
    return (
      <section className="glass-card rounded-2xl p-6 text-sm text-gray-500">
        Simpan agent terlebih dahulu, lalu atur jadwal kerjanya di sini.
      </section>
    );
  }
  if (isError) return <LoadError error={error} onRetry={() => refetch()} what="jadwal kerja" />;
  if (isLoading || !form || !data) {
    return <section className="glass-card rounded-2xl p-6"><Spinner className="mx-auto h-6 w-6 text-primary" /></section>;
  }

  const setDay = (i: number, patch: Partial<AiScheduleDay>) =>
    setForm(f => (f ? { ...f, days: f.days.map((d, idx) => (idx === i ? { ...d, ...patch } : d)) } : f));
  const dirty = JSON.stringify(form) !== JSON.stringify(data.config);

  return (
    <section className="glass-card rounded-2xl p-6">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10">
            <Clock className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-gray-900">Jadwal kerja AI</h2>
            <p className="mt-1 max-w-2xl text-sm text-gray-500">
              AI hanya membalas chat dan mengirim follow-up di dalam jam kerja. Di luar jam kerja AI diam, dan chat ditangani admin manusia.
              Kalau jadwal dimatikan, AI aktif 24 jam.
            </p>
          </div>
        </div>
        <label className="flex flex-shrink-0 cursor-pointer items-center gap-2 text-sm font-medium text-gray-700">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={form.enabled}
            onChange={e => setForm({ ...form, enabled: e.target.checked })}
          />
          Pakai jadwal
        </label>
      </div>

      <div className={`mb-4 inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${
        data.activeNow ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600'
      }`}>
        <span className={`h-2 w-2 rounded-full ${data.activeNow ? 'bg-emerald-500' : 'bg-gray-400'}`} />
        {data.activeNow ? 'Sekarang: AI sedang bekerja' : 'Sekarang: di luar jam kerja, AI diam'}
        {dirty && <span className="font-normal">(sebelum disimpan)</span>}
      </div>

      <fieldset disabled={!form.enabled} className={form.enabled ? '' : 'opacity-50'}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-gray-500">Cepat:</span>
          {PRESETS.map(p => (
            <button
              key={p.label}
              type="button"
              onClick={() => setForm({ ...form, days: p.days })}
              className="rounded-full border border-gray-200 bg-white px-3 py-1 text-xs text-gray-700 transition hover:border-primary/40 hover:text-primary"
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="mb-4 flex items-center gap-3">
          <span className="text-sm text-gray-700">Zona waktu</span>
          <select
            className={TIME_CLS}
            value={form.timezone}
            onChange={e => setForm({ ...form, timezone: e.target.value })}
          >
            {TIMEZONES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </div>

        <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
          {DAY_ORDER.map(i => {
            const d = form.days[i];
            const note = describe(d);
            return (
              <div key={i} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <label className="flex w-28 cursor-pointer items-center gap-2 text-sm font-medium text-gray-800">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={d.active} onChange={e => setDay(i, { active: e.target.checked })} />
                  {DAY_LABEL[i]}
                </label>
                <input type="time" className={TIME_CLS} value={d.start} disabled={!d.active} onChange={e => e.target.value && setDay(i, { start: e.target.value })} />
                <span className="text-sm text-gray-400">sampai</span>
                <input type="time" className={TIME_CLS} value={d.end} disabled={!d.active} onChange={e => e.target.value && setDay(i, { end: e.target.value })} />
                {note && (
                  <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                    {d.active && d.end < d.start && <Moon className="h-3.5 w-3.5" />}
                    {note}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-gray-500">
          Contoh: Senin 17:00 sampai 08:00 berarti AI aktif Senin malam sampai Selasa pagi pukul 08:00. Jam mulai sama dengan jam selesai berarti aktif 24 jam.
        </p>
      </fieldset>

      <div className="mt-5 flex justify-end">
        <button
          type="button"
          onClick={() => save.mutate(form)}
          disabled={!dirty || save.isPending}
          className="gradient-btn px-5 py-2 text-sm disabled:opacity-50"
        >
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Simpan jadwal
        </button>
      </div>
    </section>
  );
}
