import { useQuery } from '@tanstack/react-query';
import { Route, UserRound, ShieldAlert, Plus, Trash2, Info } from 'lucide-react';
import type { AgentEditor } from './useAgentEditor';
import { RoutingForm, RoutingRuleForm } from './types';
import { TEXTAREA_CLS, MAX_ROUTING_RULES } from './constants';
import { newInstructionId } from './utils';
import { labelService, userService } from '../../services/index';
import { crmApi } from '../crm/api';
import { Label, User } from '../../types';

const INPUT_CLS =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:border-primary/40 focus:outline-none focus:ring-1 focus:ring-primary/20';

function Toggle({ on, onChange, title }: { on: boolean; onChange: () => void; title?: string }) {
  return (
    <button
      type="button"
      onClick={onChange}
      title={title}
      aria-pressed={on}
      className={`relative inline-flex h-7 w-12 flex-shrink-0 items-center rounded-full transition ${on ? 'bg-success' : 'bg-gray-300'}`}
    >
      <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${on ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="text-xs text-gray-400">{hint}</span>}
    </label>
  );
}

function SectionHeader({ icon: Icon, title, description, right }: {
  icon: typeof Route; title: string; description: string; right?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex items-start justify-between gap-4">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <Icon className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          <p className="mt-1 max-w-xl text-sm text-gray-500">{description}</p>
        </div>
      </div>
      {right}
    </div>
  );
}

export default function RoutingTab({ ed }: { ed: AgentEditor }) {
  const { form, set } = ed;
  const routing = form.routing;
  const update = (patch: Partial<RoutingForm>) => set('routing', { ...routing, ...patch });
  const updateEsc = (patch: Partial<RoutingForm['escalation']>) => update({ escalation: { ...routing.escalation, ...patch } });
  const updateRule = (id: string, patch: Partial<RoutingRuleForm>) =>
    update({ rules: routing.rules.map(r => (r.id === id ? { ...r, ...patch } : r)) });
  const addRule = () =>
    update({
      rules: [...routing.rules, {
        id: newInstructionId(), name: '', enabled: true, keywordsText: '',
        assignUserId: '', labelId: '', stageId: '', replyMessage: '', stopAi: false,
      }],
    });

  const { data: users = [] } = useQuery<User[]>({ queryKey: ['users'], queryFn: userService.list });
  const { data: labels = [] } = useQuery<Label[]>({ queryKey: ['labels'], queryFn: labelService.list });
  const { data: pipelines = [] } = useQuery({ queryKey: ['crm-pipelines'], queryFn: crmApi.pipelines });

  const userSelect = (value: string, onChange: (v: string) => void, empty = '— Tidak diubah —') => (
    <select value={value} onChange={e => onChange(e.target.value)} className={INPUT_CLS}>
      <option value="">{empty}</option>
      {users.filter(u => u.isActive !== false).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>
  );
  const labelSelect = (value: string, onChange: (v: string) => void) => (
    <select value={value} onChange={e => onChange(e.target.value)} className={INPUT_CLS}>
      <option value="">— Tanpa label —</option>
      {labels.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
    </select>
  );

  return (
    <div className="space-y-6">
      {/* Eskalasi ke manusia */}
      <section className="glass-card rounded-2xl p-6">
        <SectionHeader
          icon={UserRound}
          title="Eskalasi ke manusia"
          description="AI berhenti dan menyerahkan percakapan ke admin. AI dijeda di percakapan itu sampai admin mengaktifkannya lagi dari Inbox."
          right={<Toggle on={routing.escalation.enabled} onChange={() => updateEsc({ enabled: !routing.escalation.enabled })} />}
        />
        <div className={`space-y-4 ${routing.escalation.enabled ? '' : 'pointer-events-none opacity-50'}`}>
          <Field label="Kata kunci permintaan admin" hint="Pisahkan dengan koma. Cocok sebagai kata utuh, mis. &quot;cs&quot; tidak cocok dengan &quot;discs&quot;.">
            <input value={routing.escalation.keywordsText} onChange={e => updateEsc({ keywordsText: e.target.value })} className={INPUT_CLS} />
          </Field>
          <label className="flex items-start gap-3 rounded-xl border border-gray-100 bg-gray-50/60 px-4 py-3">
            <input
              type="checkbox"
              checked={routing.escalation.onAiUnsure}
              onChange={e => updateEsc({ onAiUnsure: e.target.checked })}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <span className="text-sm text-gray-700">
              Eskalasi saat AI tidak yakin
              <span className="block text-xs text-gray-500">
                Bila jawabannya tidak ada di Basis pengetahuan, di luar wewenang, atau pelanggan komplain serius, AI menyerahkan ke admin alih-alih menjawab &quot;perlu dikonfirmasi admin&quot;.
              </span>
            </span>
          </label>
          <Field label="Pesan serah-terima">
            <textarea rows={2} value={routing.escalation.handoffMessage} onChange={e => updateEsc({ handoffMessage: e.target.value })} className={TEXTAREA_CLS} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Assign ke admin">{userSelect(routing.escalation.assignUserId, v => updateEsc({ assignUserId: v }))}</Field>
            <Field label="Tambah label">{labelSelect(routing.escalation.labelId, v => updateEsc({ labelId: v }))}</Field>
          </div>
        </div>
      </section>

      {/* Batas wewenang AI */}
      <section className="glass-card rounded-2xl p-6">
        <SectionHeader
          icon={ShieldAlert}
          title="Batas wewenang AI"
          description="Kondisi kapan AI tidak boleh menjawab sendiri. Saat terpenuhi, percakapan diserahkan ke admin dengan pesan serah-terima di atas."
        />
        <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
          <Field label="Topik yang tidak boleh dijawab AI" hint="Pisahkan dengan koma, mis. refund, pembatalan, transfer, tagihan. Berlaku walau eskalasi dimatikan.">
            <input
              value={routing.limits.blockedText}
              onChange={e => update({ limits: { ...routing.limits, blockedText: e.target.value } })}
              placeholder="refund, pembatalan, komplain pembayaran"
              className={INPUT_CLS}
            />
          </Field>
          <Field label="Maks. pesan AI per percakapan" hint="0 = tanpa batas">
            <input
              type="number"
              min={0}
              max={500}
              value={routing.limits.maxAiReplies}
              onChange={e => update({ limits: { ...routing.limits, maxAiReplies: Math.max(0, Number(e.target.value) || 0) } })}
              className={INPUT_CLS}
            />
          </Field>
        </div>
      </section>

      {/* Aturan routing */}
      <section className="glass-card rounded-2xl p-6">
        <SectionHeader
          icon={Route}
          title="Aturan routing"
          description="Jika pesan pelanggan mengandung kata kunci tertentu, jalankan aksi otomatis: assign admin, tambah label, pindah tahap pipeline CRM, atau kirim pesan tetap."
          right={<span className="text-xs text-gray-400">{routing.rules.length}/{MAX_ROUTING_RULES}</span>}
        />

        {routing.rules.length === 0 && (
          <div className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
            Belum ada aturan. Contoh: kata kunci &quot;daftar, pendaftaran&quot; → pindah ke tahap &quot;Minat&quot; dan assign ke tim pendaftaran.
          </div>
        )}

        <div className="space-y-4">
          {routing.rules.map((rule, i) => (
            <div key={rule.id} className={`rounded-xl border border-gray-200 bg-white p-4 ${rule.enabled ? '' : 'opacity-60'}`}>
              <div className="mb-3 flex items-center gap-3">
                <span className="text-sm font-semibold text-gray-900">Aturan {i + 1}</span>
                <input
                  value={rule.name}
                  onChange={e => updateRule(rule.id, { name: e.target.value })}
                  placeholder="Nama aturan (opsional)"
                  className={`${INPUT_CLS} max-w-xs`}
                />
                <div className="ml-auto flex items-center gap-2">
                  <Toggle on={rule.enabled} onChange={() => updateRule(rule.id, { enabled: !rule.enabled })} title={rule.enabled ? 'Nonaktifkan' : 'Aktifkan'} />
                  <button
                    type="button"
                    onClick={() => update({ rules: routing.rules.filter(r => r.id !== rule.id) })}
                    className="rounded-lg p-1.5 text-gray-400 transition hover:bg-red-50 hover:text-danger"
                    title="Hapus aturan"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <Field label="Jika pesan mengandung (kata kunci, pisahkan dengan koma) *">
                  <input
                    value={rule.keywordsText}
                    onChange={e => updateRule(rule.id, { keywordsText: e.target.value })}
                    placeholder="daftar, pendaftaran, cara daftar"
                    className={INPUT_CLS}
                  />
                </Field>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Assign ke">{userSelect(rule.assignUserId, v => updateRule(rule.id, { assignUserId: v }))}</Field>
                  <Field label="Tambah label">{labelSelect(rule.labelId, v => updateRule(rule.id, { labelId: v }))}</Field>
                  <Field label="Pindah tahap pipeline">
                    <select value={rule.stageId} onChange={e => updateRule(rule.id, { stageId: e.target.value })} className={INPUT_CLS}>
                      <option value="">— Tidak diubah —</option>
                      {pipelines.map(p => (
                        <optgroup key={p.id} label={p.name}>
                          {p.stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </optgroup>
                      ))}
                    </select>
                  </Field>
                </div>
                <Field
                  label="Kirim pesan tetap (opsional)"
                  hint="Bila diisi, pesan ini dikirim MENGGANTIKAN balasan AI, mis. link katalog atau formulir. Kosongkan agar AI tetap membalas seperti biasa."
                >
                  <textarea
                    rows={2}
                    value={rule.replyMessage}
                    onChange={e => updateRule(rule.id, { replyMessage: e.target.value })}
                    placeholder="Berikut katalog program kami: https://..."
                    className={TEXTAREA_CLS}
                  />
                </Field>
                <label className="inline-flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={rule.stopAi}
                    onChange={e => updateRule(rule.id, { stopAi: e.target.checked })}
                    className="h-4 w-4 accent-primary"
                  />
                  Hentikan AI di percakapan ini (serahkan ke admin)
                </label>
              </div>
            </div>
          ))}
        </div>

        {routing.rules.length < MAX_ROUTING_RULES && (
          <button
            type="button"
            onClick={addRule}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-gray-300 px-4 py-2 text-sm font-medium text-gray-600 transition hover:border-primary/40 hover:text-primary"
          >
            <Plus className="h-4 w-4" /> Tambah aturan
          </button>
        )}

        <ul className="mt-5 space-y-1.5 text-xs text-gray-500">
          {[
            'Urutan pemeriksaan: topik terlarang → permintaan admin → batas pesan AI → aturan routing.',
            'Semua aturan aktif yang cocok dijalankan. Pesan tetap diambil dari aturan pertama yang punya pesan.',
            'Hasilnya bisa dicoba di tab Uji Agent; assign, label, dan tahap pipeline hanya dijalankan di chat asli.',
          ].map(t => (
            <li key={t} className="flex items-start gap-1.5">
              <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-gray-400" /> {t}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
