import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { BarChart3, History, MessageSquare, Info, RotateCcw } from 'lucide-react';
import type { AgentEditor } from './useAgentEditor';
import { aiAgentService } from '../../services/index';
import { Spinner } from '../../components/ui/index';
import ReplyReviewSection from './ReplyReviewSection';
import LearningSuggestionsSection from './LearningSuggestionsSection';
import AdminStyleSection from './AdminStyleSection';

const RANGES = [7, 30, 90];

const FIELD_LABEL: Record<string, string> = {
  name: 'Nama', description: 'Deskripsi', provider: 'Provider', model: 'Model', temperature: 'Temperature',
  maxTokens: 'Max tokens', systemPrompt: 'System prompt', welcomeMessage: 'Pesan sambutan',
  communicationStyle: 'Gaya komunikasi', conversationFlow: 'Alur percakapan', communicationRules: 'Aturan & batasan',
  additionalInstructions: 'Instruksi tambahan', followUpConfig: 'Follow-up', routingConfig: 'Aksi & routing', isActive: 'Status',
};

function Score({ label, value, hint, suffix = '%', tone }: { label: string; value: number | null; hint: string; suffix?: string; tone?: 'good-high' | 'good-low' }) {
  const color = value === null || !tone ? 'text-gray-900'
    : (tone === 'good-high' ? value >= 80 : value <= 15) ? 'text-success'
      : (tone === 'good-high' ? value >= 60 : value <= 30) ? 'text-amber-600' : 'text-danger';
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4" title={hint}>
      <p className="flex items-center gap-1 text-xs text-gray-500">{label} <Info className="h-3 w-3 text-gray-300" /></p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value === null ? '—' : `${value}${suffix}`}</p>
    </div>
  );
}

export default function EvaluationTab({ ed }: { ed: AgentEditor }) {
  const { agent, restoreVersion } = ed;
  const agentId = agent?.id;
  const [days, setDays] = useState(30);

  const { data, isLoading } = useQuery({
    queryKey: ['ai-evaluation', agentId, days],
    queryFn: () => aiAgentService.evaluation(agentId as string, days),
    enabled: Boolean(agentId),
  });
  const { data: versions = [] } = useQuery({
    queryKey: ['ai-versions', agentId],
    queryFn: () => aiAgentService.versions(agentId as string),
    enabled: Boolean(agentId),
  });
  if (!agentId) {
    return (
      <section className="glass-card rounded-2xl p-6 text-sm text-gray-500">
        Simpan agent terlebih dahulu. Evaluasi muncul setelah agent membalas pelanggan.
      </section>
    );
  }

  const stats = new Map((data?.versionStats ?? []).map(v => [v.version, v]));

  return (
    <div className="space-y-6">
      {/* Ringkasan */}
      <section className="glass-card rounded-2xl p-6">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10">
              <BarChart3 className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-gray-900">Kualitas jawaban AI</h2>
              <p className="mt-1 max-w-xl text-sm text-gray-500">
                Dihitung dari balasan AI di chat asli. Skor adalah estimasi otomatis; arahkan kursor ke kartu untuk melihat cara hitungnya.
              </p>
            </div>
          </div>
          <div className="flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs font-medium">
            {RANGES.map(r => (
              <button key={r} type="button" onClick={() => setDays(r)}
                className={`rounded-md px-3 py-1.5 transition ${days === r ? 'bg-white text-primary shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                {r} hari
              </button>
            ))}
          </div>
        </div>

        {isLoading || !data ? (
          <div className="py-10"><Spinner className="mx-auto h-6 w-6 text-primary" /></div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-6">
              <Score label="Skor relevansi" value={data.scores.relevance} tone="good-high"
                hint="Persentase balasan AI tanpa masalah: bukan jawaban 'tidak tahu', tidak tanpa knowledge untuk pertanyaan info, tidak berulang, dan tidak dibalas negatif." />
              <Score label="Penggunaan knowledge" value={data.scores.knowledgeUsage} tone="good-high"
                hint="Dari pertanyaan informasi (harga, jadwal, syarat, dll.), berapa persen dijawab memakai Basis pengetahuan." />
              <Score label="Tingkat eskalasi" value={data.scores.escalationRate} tone="good-low"
                hint="Persentase percakapan yang diserahkan AI ke admin." />
              <Score label="Pelanggan membalas" value={data.scores.responseRate}
                hint="Persentase balasan AI yang dibalas pelanggan dalam 24 jam." />
              <Score label="Estimasi kepuasan" value={data.scores.satisfaction} tone="good-high"
                hint={`Perbandingan pesan pelanggan bernada positif (${data.scores.sentiment.positive}) vs negatif (${data.scores.sentiment.negative}) setelah dilayani AI.`} />
              <Score label="Akurasi (penilaian admin)" value={data.scores.humanAccuracy} tone="good-high"
                hint={`Dari jawaban yang sudah Anda nilai: ${data.reviews.correct} benar, ${data.reviews.wrong} keliru (${data.reviews.corrected} sudah dikoreksi ke Basis pengetahuan).`} />
            </div>

            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-500">
              <span><MessageSquare className="mr-1 inline h-3.5 w-3.5" />{data.totals.aiMessages.toLocaleString('id-ID')} pesan AI</span>
              <span>{data.totals.replies.toLocaleString('id-ID')} balasan dievaluasi</span>
              <span>{data.totals.conversations.toLocaleString('id-ID')} percakapan</span>
              {data.totals.truncated && <span className="text-amber-600">Data dibatasi 20.000 pesan terbaru</span>}
            </div>

            {data.totals.replies === 0 ? (
              <p className="mt-5 rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
                Belum ada balasan yang bisa dievaluasi pada periode ini. Pencatatan evaluasi aktif untuk balasan AI mulai sekarang.
              </p>
            ) : (
              <div className="mt-5 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.daily} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef0f4" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#9ca3af' }} tickFormatter={d => d.slice(5)} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      labelFormatter={d => `Tanggal ${d}`}
                      formatter={(v: number, name: string) => [v, name === 'flagged' ? 'Perlu ditinjau' : 'Balasan baik']}
                    />
                    <Bar dataKey={(d: { replies: number; flagged: number }) => d.replies - d.flagged} name="ok" stackId="a" fill="#0e3f96" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="flagged" name="flagged" stackId="a" fill="#f59e0b" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </>
        )}
      </section>

      {/* Tinjau & koreksi jawaban */}
      <ReplyReviewSection agentId={agentId} days={days} flagCounts={data?.flagCounts} onKnowledgeChanged={ed.reloadDoc} />

      {/* Tiru gaya admin manusia */}
      <AdminStyleSection agentId={agentId} />

      {/* Saran dari balasan admin manusia */}
      <LearningSuggestionsSection agentId={agentId} onKnowledgeChanged={ed.reloadDoc} />

      {/* Riwayat versi */}
      <section className="glass-card rounded-2xl p-6">
        <div className="mb-4 flex items-start gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10">
            <History className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-gray-900">Riwayat perubahan perilaku AI</h2>
            <p className="mt-1 max-w-xl text-sm text-gray-500">
              Setiap kali agent disimpan, konfigurasinya dicatat sebagai versi baru. Bandingkan skor tiap versi dan pulihkan versi lama bila perlu.
            </p>
          </div>
        </div>

        {!versions.length ? (
          <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
            Riwayat mulai tercatat saat agent disimpan berikutnya.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-left text-xs text-gray-500">
                  <th className="py-2 pr-3 font-medium">Versi</th>
                  <th className="py-2 pr-3 font-medium">Waktu</th>
                  <th className="py-2 pr-3 font-medium">Yang berubah</th>
                  <th className="py-2 pr-3 text-right font-medium">Balasan</th>
                  <th className="py-2 pr-3 text-right font-medium">Skor relevansi</th>
                  <th className="py-2 text-right font-medium" />
                </tr>
              </thead>
              <tbody>
                {versions.map((v, i) => {
                  const s = stats.get(v.version);
                  const isCurrent = i === 0 && v.version === agent?.version;
                  return (
                    <tr key={v.id} className="border-t border-gray-100 align-top">
                      <td className="py-2.5 pr-3 font-medium text-gray-900">
                        v{v.version}
                        {isCurrent && <span className="ml-1.5 rounded bg-green-50 px-1.5 py-0.5 text-[10px] font-medium text-success">aktif</span>}
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-gray-500">
                        {new Date(v.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                        {v.createdBy && <span className="block">oleh {v.createdBy}</span>}
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-gray-600">
                        {v.changedFields === null ? <span className="text-gray-400">Versi awal tercatat</span>
                          : v.changedFields.map(f => FIELD_LABEL[f] ?? f).join(', ')}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums text-gray-700">{s?.replies ?? 0}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums text-gray-700">
                        {s?.replies ? `${Math.round(((s.replies - s.flagged) / s.replies) * 100)}%` : '—'}
                      </td>
                      <td className="py-2.5 text-right">
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => restoreVersion(v.snapshot, v.version)}
                            className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-50"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Pulihkan
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
