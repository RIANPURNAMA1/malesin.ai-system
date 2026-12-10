import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Network, Plus, Trash2, Info, ArrowRight, Save, Loader2, ChevronUp, ChevronDown } from 'lucide-react';
import toast from 'react-hot-toast';
import type { AgentEditor } from './useAgentEditor';
import { aiAgentService, labelService } from '../../services/index';
import { LoadError } from './ui';
import { crmApi } from '../crm/api';
import { Spinner } from '../../components/ui/index';
import type { AiOrchestrationConfig, AiOrchestrationRule, AiOrchestrationTrigger, Label } from '../../types';

const INPUT_CLS =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:border-primary/40 focus:outline-none focus:ring-1 focus:ring-primary/20';
const MAX_RULES = 20;

const TRIGGERS: { id: AiOrchestrationTrigger; label: string; hint: string }[] = [
  { id: 'keyword', label: 'Kata kunci / topik', hint: 'Pesan pelanggan mengandung salah satu kata kunci.' },
  { id: 'stage', label: 'Tahap pipeline', hint: 'Deal pelanggan sedang berada di tahap yang dipilih.' },
  { id: 'label', label: 'Label percakapan', hint: 'Percakapan memiliki salah satu label yang dipilih.' },
];

const newRule = (): AiOrchestrationRule => ({
  id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `r-${Date.now()}`,
  name: '',
  enabled: true,
  trigger: 'keyword',
  keywords: [],
  stageIds: [],
  labelIds: [],
  targetAgentId: null,
  transitionMessage: '',
});

function Toggle({ on, onChange, title }: { on: boolean; onChange: () => void; title?: string }) {
  return (
    <button type="button" onClick={onChange} title={title} aria-pressed={on}
      className={`relative inline-flex h-7 w-12 flex-shrink-0 items-center rounded-full transition ${on ? 'bg-success' : 'bg-gray-300'}`}>
      <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${on ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-gray-600">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-gray-400">{hint}</span>}
    </label>
  );
}

/** Pilih banyak dengan checkbox kecil (tahap pipeline / label). */
function MultiCheck({ options, value, onChange }: {
  options: { id: string; name: string; group?: string }[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  if (!options.length) return <p className="text-xs text-gray-400">Belum ada data.</p>;
  const groups = [...new Set(options.map(o => o.group ?? ''))];
  return (
    <div className="max-h-48 space-y-2 overflow-y-auto rounded-lg border border-gray-200 bg-white p-2">
      {groups.map(g => (
        <div key={g}>
          {g && <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{g}</p>}
          <div className="flex flex-wrap gap-1.5 p-1">
            {options.filter(o => (o.group ?? '') === g).map(o => {
              const on = value.includes(o.id);
              return (
                <button key={o.id} type="button" onClick={() => onChange(on ? value.filter(v => v !== o.id) : [...value, o.id])}
                  className={`rounded-full border px-2.5 py-1 text-xs transition ${on ? 'border-primary bg-primary/10 text-primary' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                  {o.name}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function OrchestrationTab({ ed }: { ed: AgentEditor }) {
  const agentId = ed.agent?.id;
  const qc = useQueryClient();

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['ai-orchestration', agentId],
    queryFn: () => aiAgentService.orchestration(agentId as string),
    enabled: Boolean(agentId),
  });
  const { data: labels = [] } = useQuery<Label[]>({ queryKey: ['labels'], queryFn: labelService.list });
  const { data: pipelines = [] } = useQuery({ queryKey: ['crm-pipelines'], queryFn: crmApi.pipelines });

  const [config, setConfig] = useState<AiOrchestrationConfig | null>(null);
  const [keywordDrafts, setKeywordDrafts] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!data) return;
    setConfig(data.config);
    setKeywordDrafts(Object.fromEntries(data.config.rules.map(r => [r.id, r.keywords.join(', ')])));
  }, [data]);

  const stageOptions = useMemo(
    () => pipelines.flatMap(p => p.stages.map(s => ({ id: s.id, name: s.name, group: p.name }))),
    [pipelines]
  );
  const labelOptions = useMemo(() => labels.map(l => ({ id: l.id, name: l.name })), [labels]);
  const agents = data?.agents ?? [];

  const save = useMutation({
    mutationFn: (c: AiOrchestrationConfig) => aiAgentService.saveOrchestration(agentId as string, c),
    onSuccess: saved => {
      toast.success('Pengaturan orkestrasi disimpan');
      qc.setQueryData(['ai-orchestration', agentId], (old: typeof data) => (old ? { ...old, config: saved } : old));
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal menyimpan orkestrasi'),
  });

  if (!agentId) {
    return (
      <section className="glass-card rounded-2xl p-6 text-sm text-gray-500">
        Simpan agent ini terlebih dahulu untuk mengatur orkestrasi.
      </section>
    );
  }
  if (isError) return <LoadError error={error} onRetry={() => refetch()} what="pengaturan orkestrasi" />;
  if (isLoading || !config) return <div className="py-16"><Spinner className="mx-auto h-6 w-6 text-primary" /></div>;

  const update = (patch: Partial<AiOrchestrationConfig>) => setConfig(c => (c ? { ...c, ...patch } : c));
  const updateRule = (id: string, patch: Partial<AiOrchestrationRule>) =>
    update({ rules: config.rules.map(r => (r.id === id ? { ...r, ...patch } : r)) });
  const moveRule = (index: number, step: number) => {
    const rules = [...config.rules];
    const [r] = rules.splice(index, 1);
    rules.splice(index + step, 0, r);
    update({ rules });
  };

  const handleSave = () => {
    const rules = config.rules.map(r => ({
      ...r,
      keywords: (keywordDrafts[r.id] ?? r.keywords.join(', ')).split(',').map(k => k.trim()).filter(Boolean),
    }));
    save.mutate({ ...config, rules });
  };

  return (
    <div className="space-y-6">
      <section className="glass-card rounded-2xl p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10">
              <Network className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-gray-900">Orkestrasi</h2>
              <p className="mt-1 max-w-xl text-sm text-gray-500">
                Serahkan percakapan dari agent <b>{ed.agent?.name}</b> ke agent spesialis lain berdasarkan topik, tahap pipeline,
                atau label. Riwayat chat dan data pelanggan ikut terbawa, jadi pelanggan tidak perlu mengulang.
              </p>
            </div>
          </div>
          <Toggle on={config.enabled} onChange={() => update({ enabled: !config.enabled })} title="Aktifkan orkestrasi" />
        </div>

        <div className="mt-5 grid gap-3 rounded-xl border border-gray-100 bg-gray-50/60 p-4 text-xs text-gray-500 sm:grid-cols-3">
          <p className="flex gap-2"><Info className="h-4 w-4 flex-shrink-0 text-primary" /> Aturan dicek dari atas ke bawah setiap ada pesan pelanggan saat agent ini sedang menangani.</p>
          <p className="flex gap-2"><Info className="h-4 w-4 flex-shrink-0 text-primary" /> Agent tujuan melanjutkan dengan aturannya sendiri, termasuk menyerahkan kembali bila diatur.</p>
          <p className="flex gap-2"><Info className="h-4 w-4 flex-shrink-0 text-primary" /> Admin bisa mengganti agent yang menangani langsung dari inbox.</p>
        </div>

        <div className="mt-4 flex items-center gap-3 text-sm text-gray-600">
          <span>Maksimal serah terima per percakapan</span>
          <input type="number" min={1} max={10} value={config.maxHandoffs}
            onChange={e => update({ maxHandoffs: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })}
            className={`${INPUT_CLS} w-20`} />
          <span className="text-xs text-gray-400">mencegah agent saling lempar</span>
        </div>
      </section>

      {!agents.length && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-700">
          Belum ada agent lain. Buat agent spesialis dulu (mis. "Agent Support") supaya bisa dipilih sebagai tujuan.
        </p>
      )}

      <div className={`space-y-4 ${config.enabled ? '' : 'opacity-60'}`}>
        {config.rules.map((rule, i) => {
          const trigger = TRIGGERS.find(t => t.id === rule.trigger)!;
          return (
            <section key={rule.id} className="rounded-xl border border-gray-200 bg-white p-5">
              <div className="mb-4 flex items-center gap-3">
                <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-semibold text-gray-600">{i + 1}</span>
                <input value={rule.name} onChange={e => updateRule(rule.id, { name: e.target.value })}
                  placeholder="Nama aturan, mis. Pertanyaan teknis" className={`${INPUT_CLS} flex-1`} />
                <button type="button" onClick={() => moveRule(i, -1)} disabled={i === 0} className="rounded p-1 text-gray-400 hover:bg-gray-100 disabled:opacity-30" aria-label="Naik">
                  <ChevronUp className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => moveRule(i, 1)} disabled={i === config.rules.length - 1} className="rounded p-1 text-gray-400 hover:bg-gray-100 disabled:opacity-30" aria-label="Turun">
                  <ChevronDown className="h-4 w-4" />
                </button>
                <Toggle on={rule.enabled} onChange={() => updateRule(rule.id, { enabled: !rule.enabled })} title="Aktif" />
                <button type="button" onClick={() => update({ rules: config.rules.filter(r => r.id !== rule.id) })}
                  className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-danger" aria-label="Hapus aturan">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-start">
                <div className="space-y-3">
                  <Field label="Jika" hint={trigger.hint}>
                    <select value={rule.trigger} onChange={e => updateRule(rule.id, { trigger: e.target.value as AiOrchestrationTrigger })} className={INPUT_CLS}>
                      {TRIGGERS.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                    </select>
                  </Field>
                  {rule.trigger === 'keyword' && (
                    <Field label="Kata kunci" hint="Pisahkan dengan koma.">
                      <input value={keywordDrafts[rule.id] ?? ''} onChange={e => setKeywordDrafts(d => ({ ...d, [rule.id]: e.target.value }))}
                        placeholder="error, tidak bisa login, gagal bayar" className={INPUT_CLS} />
                    </Field>
                  )}
                  {rule.trigger === 'stage' && (
                    <MultiCheck options={stageOptions} value={rule.stageIds} onChange={v => updateRule(rule.id, { stageIds: v })} />
                  )}
                  {rule.trigger === 'label' && (
                    <MultiCheck options={labelOptions} value={rule.labelIds} onChange={v => updateRule(rule.id, { labelIds: v })} />
                  )}
                </div>

                <ArrowRight className="mx-auto hidden h-5 w-5 text-gray-300 md:mt-8 md:block" />

                <div className="space-y-3">
                  <Field label="Serahkan ke agent">
                    <select value={rule.targetAgentId ?? ''} onChange={e => updateRule(rule.id, { targetAgentId: e.target.value || null })} className={INPUT_CLS}>
                      <option value="">— Pilih agent —</option>
                      {agents.map(a => <option key={a.id} value={a.id}>{a.name}{a.isActive ? '' : ' (nonaktif)'}</option>)}
                    </select>
                  </Field>
                  <Field label="Pesan transisi ke pelanggan (opsional)" hint="Dikirim sebelum agent baru menjawab. Kosongkan agar langsung dijawab.">
                    <textarea rows={2} value={rule.transitionMessage} onChange={e => updateRule(rule.id, { transitionMessage: e.target.value })}
                      placeholder="Baik kak, saya sambungkan ke tim teknis kami ya 🙏" className={INPUT_CLS} />
                  </Field>
                </div>
              </div>
            </section>
          );
        })}

        <button type="button" disabled={config.rules.length >= MAX_RULES}
          onClick={() => update({ rules: [...config.rules, newRule()] })}
          className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-gray-200 py-3 text-sm font-medium text-gray-500 hover:border-primary/40 hover:text-primary disabled:opacity-40">
          <Plus className="h-4 w-4" /> Tambah aturan serah terima
        </button>
      </div>

      <div className="flex justify-end">
        <button type="button" onClick={handleSave} disabled={save.isPending} className="gradient-btn px-5 py-2.5 text-sm disabled:opacity-50">
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Simpan orkestrasi
        </button>
      </div>
    </div>
  );
}
