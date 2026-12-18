import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Workflow, Bot, Clock, Repeat, Route, Coins, KanbanSquare, ReceiptText, Megaphone, Link2, MessageSquare, ArrowRight, Activity } from 'lucide-react';
import api from '../services/api';
import { Spinner } from '../components/ui/index';

interface Overview {
  last24h: { aiReplies: number; followUps: number; pipelineReads: number; stageMoves: number; paymentProofs: number };
  agents: {
    id: string; name: string; isActive: boolean; provider: string; model: string; channels: string[];
    schedule: { enabled: boolean; activeNow: boolean };
    followUp: { enabled: boolean; steps: number };
    routing: { escalation: boolean; rules: number };
    tokenSaver: 'OFF' | 'BALANCED' | 'MAX' | 'CUSTOM';
  }[];
  pipelines: { id: string; name: string; isDefault: boolean; autoMode: 'AUTO' | 'SUGGEST' | 'MANUAL'; autoCreateDeals: boolean; lostAfterDays: number; paymentProof: boolean }[];
  broadcasts: { running: number; scheduled: number; paused: number; draft: number };
  leadSources: { active: number; total: number };
  channels: { id: string; name: string; type: string; isActive: boolean; aiEnabled: boolean }[];
}

const AUTO_MODE = { AUTO: 'Otomatis', SUGGEST: 'Saran saja', MANUAL: 'Manual' } as const;
const SAVER = { OFF: 'Mati', BALANCED: 'Seimbang', MAX: 'Maksimal', CUSTOM: 'Custom' } as const;

function Pill({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${on ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-emerald-500' : 'bg-gray-400'}`} />
      {children}
    </span>
  );
}

function Section({ icon: Icon, title, desc, children }: { icon: typeof Bot; title: string; desc: string; children: React.ReactNode }) {
  return (
    <section className="glass-card rounded-2xl p-5">
      <div className="mb-4 flex items-start gap-3">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10"><Icon className="h-5 w-5 text-primary" /></div>
        <div>
          <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
          <p className="text-xs text-gray-500">{desc}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function Row({ icon: Icon, label, children, to, action }: { icon: typeof Bot; label: string; children: React.ReactNode; to: string; action: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 py-2.5 first:border-t-0">
      <Icon className="h-4 w-4 flex-shrink-0 text-gray-400" />
      <span className="w-40 flex-shrink-0 text-sm text-gray-700">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
      <Link to={to} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">{action}<ArrowRight className="h-3 w-3" /></Link>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-4 py-3">
      <p className="text-[11px] font-medium text-gray-500">{label}</p>
      <p className="mt-0.5 text-xl font-semibold text-gray-900">{value.toLocaleString('id-ID')}</p>
    </div>
  );
}

/** Pusat kontrol otomasi: status semua otomasi yang berjalan + jalan pintas ke pengaturannya. */
export default function AutomationPage() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['automation-overview'],
    queryFn: () => api.get<{ data: Overview }>('/automation/overview').then(r => r.data.data),
    refetchInterval: 60_000,
  });

  return (
    <div className="h-full overflow-y-auto scrollbar-thin">
      <div className="mx-auto max-w-5xl space-y-5 p-4 lg:p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10"><Workflow className="h-6 w-6 text-primary" /></div>
          <div>
            <h1 className="text-lg font-semibold text-gray-900">Automation</h1>
            <p className="text-sm text-gray-500">Semua otomasi yang sedang berjalan di satu tempat. Klik tautan di kanan untuk mengubah pengaturannya.</p>
          </div>
        </div>

        {isLoading && <div className="py-16"><Spinner className="mx-auto h-6 w-6 text-primary" /></div>}
        {isError && (
          <div className="glass-card rounded-2xl p-6 text-sm">
            <p className="font-semibold text-red-600">Gagal memuat data otomasi.</p>
            <p className="mt-1 text-gray-600">Kalau backend baru diperbarui, build ulang dan restart backend, lalu muat ulang halaman.</p>
            <button onClick={() => refetch()} className="mt-3 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">Coba lagi</button>
          </div>
        )}

        {data && (
          <>
            <section>
              <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-gray-500"><Activity className="h-3.5 w-3.5" />Aktivitas otomasi 24 jam terakhir</p>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                <Stat label="Balasan AI" value={data.last24h.aiReplies} />
                <Stat label="Follow-up terkirim" value={data.last24h.followUps} />
                <Stat label="Deal dipindah otomatis" value={data.last24h.stageMoves} />
                <Stat label="Analisis pipeline AI" value={data.last24h.pipelineReads} />
                <Stat label="Bukti bayar dibaca" value={data.last24h.paymentProofs} />
              </div>
            </section>

            <Section icon={Bot} title="AI Agent" desc="Membalas chat, mengirim follow-up, dan mengalihkan ke admin.">
              {data.agents.length === 0 && <p className="text-sm text-gray-500">Belum ada AI Agent. <Link to="/ai-agents/new" className="text-primary hover:underline">Buat agent</Link></p>}
              <div className="space-y-4">
                {data.agents.map(a => (
                  <div key={a.id} className="rounded-xl border border-gray-200 bg-white px-4 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-gray-900">{a.name}</span>
                        <Pill on={a.isActive}>{a.isActive ? 'Aktif' : 'Nonaktif'}</Pill>
                        <span className="font-mono text-[11px] text-gray-400">{a.model}</span>
                      </div>
                      <span className="text-xs text-gray-500">
                        <MessageSquare className="mr-1 inline h-3 w-3" />
                        {a.channels.length ? a.channels.join(', ') : 'Belum dipakai kanal mana pun'}
                      </span>
                    </div>
                    <Row icon={Clock} label="Jadwal kerja" to={`/ai-agents/${a.id}`} action="Atur">
                      <Pill on={!a.schedule.enabled || a.schedule.activeNow}>
                        {!a.schedule.enabled ? 'Tanpa jadwal (24 jam)' : a.schedule.activeNow ? 'Sedang bekerja' : 'Di luar jam kerja, AI diam'}
                      </Pill>
                    </Row>
                    <Row icon={Repeat} label="Follow-up otomatis" to={`/ai-agents/${a.id}`} action="Atur">
                      <Pill on={a.followUp.enabled}>{a.followUp.enabled ? `Aktif · ${a.followUp.steps} tahap` : 'Mati'}</Pill>
                    </Row>
                    <Row icon={Route} label="Routing & eskalasi" to={`/ai-agents/${a.id}`} action="Atur">
                      <Pill on={a.routing.escalation}>{a.routing.escalation ? 'Eskalasi ke admin aktif' : 'Eskalasi mati'}</Pill>
                      <span className="text-xs text-gray-500">{a.routing.rules} aturan</span>
                    </Row>
                    <Row icon={Coins} label="Hemat token" to={`/ai-agents/${a.id}`} action="Atur">
                      <Pill on={a.tokenSaver !== 'OFF'}>{SAVER[a.tokenSaver]}</Pill>
                    </Row>
                  </div>
                ))}
              </div>
            </Section>

            <Section icon={KanbanSquare} title="Pipeline CRM" desc="Deal dibuat dan dipindah tahap otomatis dari isi chat.">
              {data.pipelines.map(p => (
                <div key={p.id} className="mb-3 rounded-xl border border-gray-200 bg-white px-4 py-2 last:mb-0">
                  <p className="py-2 text-sm font-semibold text-gray-900">{p.name}{p.isDefault && <span className="ml-2 text-[11px] font-normal text-gray-400">default</span>}</p>
                  <Row icon={KanbanSquare} label="Mode otomasi" to="/pipeline" action="Atur">
                    <Pill on={p.autoMode !== 'MANUAL'}>{AUTO_MODE[p.autoMode]}</Pill>
                  </Row>
                  <Row icon={KanbanSquare} label="Deal otomatis" to="/pipeline" action="Atur">
                    <Pill on={p.autoCreateDeals}>{p.autoCreateDeals ? 'Chat pertama jadi Lead' : 'Mati'}</Pill>
                    <span className="text-xs text-gray-500">{p.lostAfterDays > 0 ? `Batal otomatis setelah ${p.lostAfterDays} hari diam` : 'Tanpa batal otomatis'}</span>
                  </Row>
                  <Row icon={ReceiptText} label="Baca bukti bayar" to="/pipeline" action="Atur">
                    <Pill on={p.paymentProof}>{p.paymentProof ? 'Aktif, hasil jadi saran closing' : 'Mati'}</Pill>
                  </Row>
                </div>
              ))}
            </Section>

            <div className="grid gap-5 md:grid-cols-2">
              <Section icon={Megaphone} title="Broadcast" desc="Pesan massal terjadwal.">
                <Row icon={Megaphone} label="Berjalan" to="/broadcasts" action="Buka"><Pill on={data.broadcasts.running > 0}>{data.broadcasts.running} campaign</Pill></Row>
                <Row icon={Megaphone} label="Terjadwal" to="/broadcasts" action="Buka"><Pill on={data.broadcasts.scheduled > 0}>{data.broadcasts.scheduled} campaign</Pill></Row>
                <Row icon={Megaphone} label="Dijeda" to="/broadcasts" action="Buka"><Pill on={false}>{data.broadcasts.paused} campaign</Pill></Row>
              </Section>
              <Section icon={Link2} title="Sumber lead" desc="Kata kunci dari link iklan yang dikenali otomatis.">
                <Row icon={Link2} label="Link aktif" to="/lead-sources" action="Atur">
                  <Pill on={data.leadSources.active > 0}>{data.leadSources.active} dari {data.leadSources.total}</Pill>
                </Row>
              </Section>
            </div>

            <Section icon={MessageSquare} title="Kanal" desc="AI membalas otomatis hanya di kanal yang AI-nya aktif.">
              {data.channels.length === 0 && <p className="text-sm text-gray-500">Belum ada kanal.</p>}
              {data.channels.map(c => (
                <Row key={c.id} icon={MessageSquare} label={c.name} to="/channels" action="Atur">
                  <Pill on={c.isActive}>{c.isActive ? 'Terhubung' : 'Nonaktif'}</Pill>
                  <Pill on={c.aiEnabled}>{c.aiEnabled ? 'AI membalas' : 'AI mati'}</Pill>
                </Row>
              ))}
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
