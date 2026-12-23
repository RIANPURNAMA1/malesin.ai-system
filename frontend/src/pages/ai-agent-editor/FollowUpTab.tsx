import { FolderOpen, Plus, Trash2, Sparkles, FileText, Info } from 'lucide-react';
import type { AgentEditor } from './useAgentEditor';
import { FollowUpForm, FollowUpStepForm, DelayUnit } from './types';
import { TEXTAREA_CLS, MAX_FOLLOWUP_STEPS } from './constants';
import { newInstructionId } from './utils';

const INPUT_CLS =
  'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-primary/40 focus:outline-none focus:ring-1 focus:ring-primary/20';

const UNIT_LABEL: Record<DelayUnit, string> = { minutes: 'menit', hours: 'jam', days: 'hari' };
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const pad = (h: number) => `${String(h).padStart(2, '0')}.00`;

/** Jadwal bawaan sesuai rekomendasi: 1 jam, 1 hari, 3 hari. */
function presetSteps(): FollowUpStepForm[] {
  return [
    { id: newInstructionId(), delayValue: 1, delayUnit: 'hours', mode: 'TEMPLATE', message: 'Halo {nama} 😊 Apakah ada yang masih ingin ditanyakan? Kami siap membantu ya.' },
    { id: newInstructionId(), delayValue: 1, delayUnit: 'days', mode: 'AI', message: 'Ingatkan pelanggan dengan ramah tentang topik terakhir yang dibahas dan tawarkan bantuan.' },
    { id: newInstructionId(), delayValue: 3, delayUnit: 'days', mode: 'TEMPLATE', message: 'Halo {nama}, kami follow-up lagi ya 🙏 Kalau masih berminat, balas pesan ini dan kami bantu prosesnya.' },
  ];
}

export default function FollowUpTab({ ed }: { ed: AgentEditor }) {
  const { form, set } = ed;
  const fu = form.followUp;
  const update = (patch: Partial<FollowUpForm>) => set('followUp', { ...fu, ...patch });
  const updateStep = (id: string, patch: Partial<FollowUpStepForm>) =>
    update({ steps: fu.steps.map(s => (s.id === id ? { ...s, ...patch } : s)) });
  const addStep = () =>
    update({ steps: [...fu.steps, { id: newInstructionId(), delayValue: 1, delayUnit: 'days', mode: 'TEMPLATE', message: '' }] });

  return (
    <div className="space-y-6">
      {/* Pengaturan umum */}
      <section className="divide-y divide-gray-200 rounded-lg border border-gray-200">
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Aktifkan follow-up</h3>
            <p className="mt-0.5 text-xs text-gray-500">Berhenti sendiri begitu pelanggan membalas.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={fu.enabled}
            aria-label="Aktifkan follow-up"
            onClick={() => update({ enabled: !fu.enabled, ...(!fu.enabled && fu.steps.length === 0 ? { steps: presetSteps() } : {}) })}
            className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition ${fu.enabled ? 'bg-primary' : 'bg-gray-300'}`}
            title={fu.enabled ? 'Nonaktifkan follow-up' : 'Aktifkan follow-up'}
          >
            <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${fu.enabled ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Jam kirim (WIB)</h3>
            <p className="mt-0.5 text-xs text-gray-500">Di luar jam ini follow-up ditunda. Jam sama berarti 24 jam.</p>
          </div>
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <select aria-label="Jam mulai kirim" value={fu.sendStartHour} onChange={e => update({ sendStartHour: Number(e.target.value) })} className={INPUT_CLS}>
              {HOURS.map(h => <option key={h} value={h}>{pad(h)}</option>)}
            </select>
            sampai
            <select aria-label="Jam selesai kirim" value={fu.sendEndHour} onChange={e => update({ sendEndHour: Number(e.target.value) })} className={INPUT_CLS}>
              {HOURS.map(h => <option key={h} value={h}>{pad(h)}</option>)}
            </select>
          </div>
        </div>
      </section>

      {fu.steps.length === 0 ? (
        <section className="flex flex-col items-center px-4 py-14 text-center">
          <div className="flex h-24 w-24 items-center justify-center rounded-3xl bg-gradient-to-br from-primary/5 to-primary/20">
            <FolderOpen className="h-10 w-10 text-primary" strokeWidth={1.5} />
          </div>
          <h3 className="mt-4 text-base font-bold text-gray-900">Belum ada follow-up</h3>
          <p className="mt-1 text-sm text-gray-500">Mulai dengan menambahkan pesan follow-up pertama.</p>
          <button type="button" onClick={addStep} className="gradient-btn mt-4 rounded-lg px-3 py-2 text-xs">
            <Plus className="h-4 w-4" /> Tambah follow-up
          </button>
          <button type="button" onClick={() => update({ steps: presetSteps() })} className="mt-3 text-xs font-medium text-primary hover:underline">
            Pakai jadwal rekomendasi (1 jam, 1 hari, 3 hari)
          </button>
        </section>
      ) : (
      <section>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-gray-900">
            Pesan follow-up <span className="ml-1 font-normal text-gray-500">{fu.steps.length}/{MAX_FOLLOWUP_STEPS}</span>
          </h3>
          {fu.steps.length < MAX_FOLLOWUP_STEPS && (
            <button type="button" onClick={addStep} className="gradient-btn rounded-lg px-3 py-2 text-xs">
              <Plus className="h-4 w-4" /> Tambah follow-up
            </button>
          )}
        </div>

        <div className="space-y-3">
          {fu.steps.map((step, i) => (
            <div key={step.id} className="overflow-hidden rounded-lg border border-gray-200 bg-white">
              <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 bg-gray-50 px-4 py-2 text-sm text-gray-700">
                <span className="font-semibold text-gray-900">Follow-up {i + 1}</span>
                <span className="text-gray-400">·</span>
                kirim
                <input
                  type="number"
                  min={1}
                  value={step.delayValue}
                  onChange={e => updateStep(step.id, { delayValue: e.target.value === '' ? '' : Math.max(0, Number(e.target.value)) })}
                  className={`${INPUT_CLS} w-20`}
                />
                <select
                  value={step.delayUnit}
                  onChange={e => updateStep(step.id, { delayUnit: e.target.value as DelayUnit })}
                  className={INPUT_CLS}
                >
                  {(Object.keys(UNIT_LABEL) as DelayUnit[]).map(u => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}
                </select>
                setelah pesan terakhir
                <button
                  type="button"
                  onClick={() => update({ steps: fu.steps.filter(s => s.id !== step.id) })}
                  className="ml-auto rounded-lg p-1.5 text-gray-400 transition hover:bg-red-50 hover:text-danger"
                  title="Hapus follow-up"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="p-4">
              <div className="mb-2 inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs font-medium">
                {([
                  { mode: 'TEMPLATE', label: 'Pesan tetap', icon: FileText },
                  { mode: 'AI', label: 'Ditulis AI', icon: Sparkles },
                ] as const).map(opt => (
                  <button
                    key={opt.mode}
                    type="button"
                    onClick={() => updateStep(step.id, { mode: opt.mode })}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${step.mode === opt.mode ? 'bg-white text-primary shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                  >
                    <opt.icon className="h-3.5 w-3.5" /> {opt.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={3}
                maxLength={1000}
                value={step.message}
                onChange={e => updateStep(step.id, { message: e.target.value })}
                placeholder={step.mode === 'AI'
                  ? 'Instruksi untuk AI, mis. "Ingatkan soal promo pendaftaran dan tanyakan apakah ada kendala."'
                  : 'Pesan yang dikirim apa adanya. Gunakan {nama} untuk nama pelanggan.'}
                className={TEXTAREA_CLS}
              />
              <p className="mt-1 text-xs text-gray-400">
                {step.mode === 'AI'
                  ? 'AI menulis pesan sesuai riwayat percakapan, Perilaku AI, dan Basis pengetahuan, mengikuti instruksi ini.'
                  : 'Dikirim persis seperti ditulis. {nama} diganti nama kontak (atau "Kak" bila nama tidak tersedia).'}
              </p>
              </div>
            </div>
          ))}
        </div>

      </section>
      )}

        <ul className="space-y-1.5 text-xs text-gray-500">
          {[
            'Jeda dihitung dari pesan terakhir kita yang belum dibalas pelanggan (bukan dari follow-up sebelumnya).',
            'Berhenti otomatis saat pelanggan membalas, saat percakapan ditutup, atau saat admin mengambil alih.',
            'Tidak dikirim ke kontak yang dikecualikan dari AI atau yang belum pernah mengirim pesan (mis. hanya menerima broadcast).',
          ].map(t => (
            <li key={t} className="flex items-start gap-1.5">
              <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-gray-400" /> {t}
            </li>
          ))}
        </ul>
    </div>
  );
}
