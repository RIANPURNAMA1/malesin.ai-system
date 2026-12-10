import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, ThumbsUp, ExternalLink, Search, FlaskConical, Sparkles, Copy,
  ChevronLeft, ChevronRight, BookOpenCheck, ScrollText, MessageCircleQuestion, Loader2, EyeOff,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { aiAgentService } from '../../services/index';
import { Spinner } from '../../components/ui/index';
import type {
  AiReplyFilter, AiReplyFlag, AiReplyItem, AiWrongReason, AiCorrectionTarget, AiReplyContextMessage,
} from '../../types';

export const FLAG_META: Record<AiReplyFlag, { label: string; hint: string; cls: string }> = {
  fallback: { label: 'Jawaban "tidak tahu"', hint: 'AI melempar ke admin / menyebut info belum tersedia', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  'no-knowledge': { label: 'Tanpa knowledge', hint: 'Pertanyaan informasi dijawab tanpa Basis pengetahuan yang cocok', cls: 'bg-orange-50 text-orange-700 border-orange-200' },
  repeated: { label: 'Berulang', hint: 'Jawaban mirip jawaban sebelumnya dan harus disusun ulang', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
  escalated: { label: 'Dieskalasi', hint: 'Percakapan diserahkan ke admin', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  negative: { label: 'Respons negatif', hint: 'Pelanggan membalas dengan nada kecewa/bingung', cls: 'bg-red-50 text-red-700 border-red-200' },
};

const FILTERS: { id: AiReplyFilter; label: string }[] = [
  { id: 'flagged', label: 'Perlu ditinjau' },
  { id: 'pending', label: 'Belum dinilai' },
  { id: 'all', label: 'Semua' },
  { id: 'wrong', label: 'Keliru' },
  { id: 'corrected', label: 'Sudah dikoreksi' },
  { id: 'correct', label: 'Benar' },
];

/** Alasan keliru + tujuan koreksi yang paling cocok untuk alasan itu. */
const REASONS: { id: AiWrongReason; label: string; target: AiCorrectionTarget }[] = [
  { id: 'wrong-info', label: 'Info salah', target: 'qa' },
  { id: 'outdated', label: 'Info kedaluwarsa', target: 'qa' },
  { id: 'incomplete', label: 'Kurang lengkap', target: 'qa' },
  { id: 'off-topic', label: 'Tidak nyambung', target: 'instruction' },
  { id: 'tone', label: 'Gaya bahasa', target: 'instruction' },
  { id: 'other', label: 'Lainnya', target: 'qa' },
];

const TARGETS: { id: AiCorrectionTarget; label: string; icon: typeof ScrollText; hint: string }[] = [
  {
    id: 'qa',
    label: 'Jawaban Q&A',
    icon: MessageCircleQuestion,
    hint: 'Untuk info yang salah/kurang. AI memakai jawaban ini setiap ada pertanyaan serupa.',
  },
  {
    id: 'instruction',
    label: 'Aturan di instruksi',
    icon: ScrollText,
    hint: 'Untuk sikap, gaya, atau alur yang salah. Ditambahkan ke dokumen instruksi, bagian "Koreksi dari evaluasi".',
  },
];

const inputCls = 'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';
const chipCls = (active: boolean) =>
  `rounded-full border px-3 py-1 text-xs font-medium transition ${active ? 'border-primary bg-primary text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'}`;

const formatTime = (iso: string) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

/** Status singkat di daftar kiri. */
function StatusDot({ item }: { item: AiReplyItem }) {
  const v = item.review?.verdict;
  const cls = v === 'correct' ? 'bg-success' : v === 'wrong' ? 'bg-danger' : v === 'ignored' ? 'bg-gray-300' : item.flags.length ? 'bg-amber-400' : 'bg-gray-200';
  const title = v === 'correct' ? 'Benar' : v === 'wrong' ? 'Keliru' : v === 'ignored' ? 'Diabaikan' : 'Belum dinilai';
  return <span title={title} className={`mt-1.5 h-2 w-2 flex-shrink-0 rounded-full ${cls}`} />;
}

function VerdictBadge({ item }: { item: AiReplyItem }) {
  const r = item.review;
  if (!r) return null;
  if (r.verdict === 'ignored') return <span className="rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] text-gray-500">Diabaikan</span>;
  if (r.verdict === 'correct') return <span className="rounded-full border border-green-200 bg-green-50 px-2 py-0.5 text-[11px] font-medium text-green-700">Benar</span>;
  const where = r.target === 'instruction' ? ' · aturan di instruksi' : r.knowledgeId ? ' · Q&A' : '';
  return <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">Keliru{where}</span>;
}

/** Potongan chat: pelanggan kiri, AI/admin kanan, jawaban yang dinilai diberi garis merah. */
function Thread({ messages, loading }: { messages?: AiReplyContextMessage[]; loading: boolean }) {
  const targetRef = useRef<HTMLDivElement>(null);
  useEffect(() => { targetRef.current?.scrollIntoView({ block: 'center' }); }, [messages]);
  if (loading) return <div className="py-10"><Spinner className="mx-auto h-5 w-5 text-primary" /></div>;
  if (!messages?.length) return <p className="py-6 text-center text-xs text-gray-400">Percakapan tidak ditemukan.</p>;
  return (
    <div className="max-h-[360px] space-y-2 overflow-y-auto rounded-xl bg-[#efeae2] p-3">
      {messages.map(m => {
        const inbound = m.direction === 'INBOUND';
        return (
          <div key={m.id} ref={m.isTarget ? targetRef : undefined} className={`flex ${inbound ? 'justify-start' : 'justify-end'}`}>
            <div
              className={`max-w-[85%] rounded-lg px-3 py-1.5 text-sm shadow-sm ${inbound ? 'bg-white' : 'bg-[#d9fdd3]'} ${
                m.isTarget ? 'ring-2 ring-red-400 ring-offset-1' : m.isTarget === false && !inbound ? 'opacity-90' : ''
              }`}
            >
              {!inbound && (
                <p className={`mb-0.5 text-[10px] font-semibold ${m.isTarget ? 'text-red-600' : 'text-gray-500'}`}>
                  {m.isTarget ? 'AI · jawaban yang dinilai' : m.fromAi ? 'AI' : 'Admin'}
                </p>
              )}
              <p className="whitespace-pre-wrap break-words text-gray-800">{m.content || <i className="text-gray-400">[media]</i>}</p>
              <p className="mt-0.5 text-right text-[10px] text-gray-400">
                {new Date(m.sentAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Riwayat chat sebelum jawaban yang dinilai → payload uji (riwayat + pesan pelanggan terakhir). */
function testInput(messages: AiReplyContextMessage[] | undefined, fallbackQuestion: string) {
  const idx = messages?.findIndex(m => m.isTarget) ?? -1;
  const before = idx > 0 && messages ? messages.slice(0, idx) : [];
  let cut = before.length;
  while (cut > 0 && before[cut - 1].direction === 'INBOUND') cut--;
  const trailing = before.slice(cut).map(m => m.content).filter(Boolean).join('\n');
  const history = before.slice(0, cut)
    .filter(m => m.content.trim())
    .map(m => ({ role: m.direction === 'INBOUND' ? 'user' as const : 'assistant' as const, content: m.content }));
  return { history, message: trailing || fallbackQuestion };
}

export function ReviewDetail({ item, agentId, onDone, onKnowledgeChanged }: {
  item: AiReplyItem;
  agentId: string;
  /** Dipanggil setelah penilaian tersimpan; advance = lanjut ke jawaban berikutnya. */
  onDone: (advance: boolean) => void;
  onKnowledgeChanged?: () => boolean | void;
}) {
  const qc = useQueryClient();
  const review = item.review;
  const [reason, setReason] = useState<AiWrongReason>(review?.reason ?? 'wrong-info');
  const [target, setTarget] = useState<AiCorrectionTarget>(review?.target ?? 'qa');
  const [targetTouched, setTargetTouched] = useState(Boolean(review?.target));
  const [question, setQuestion] = useState(item.question ?? '');
  const [answer, setAnswer] = useState(review?.correctAnswer ?? '');
  const [note, setNote] = useState(review?.note ?? '');
  const [retest, setRetest] = useState<string | null>(null);

  const { data: ctx, isLoading: loadingCtx } = useQuery({
    queryKey: ['ai-eval-context', agentId, item.messageId],
    queryFn: () => aiAgentService.evaluationContext(agentId, item.messageId),
  });
  const input = useMemo(() => testInput(ctx?.messages, item.question ?? question), [ctx, item.question, question]);

  const pickReason = (r: (typeof REASONS)[number]) => {
    setReason(r.id);
    if (!targetTouched) setTarget(r.target);
  };

  const fail = (fallback: string) => (err: any) => toast.error(err?.response?.data?.message || fallback);
  const afterSave = (message: string, advance: boolean, knowledgeChanged = false) => {
    toast.success(message);
    qc.invalidateQueries({ queryKey: ['ai-knowledge', agentId] });
    if (knowledgeChanged && onKnowledgeChanged && onKnowledgeChanged() === false) {
      toast('Dokumen instruksi di tab Basis pengetahuan sedang diedit. Simpan dulu, lalu muat ulang halaman untuk melihat aturan baru.', { icon: 'ℹ️' });
    }
    onDone(advance);
  };

  const mark = useMutation({
    mutationFn: (verdict: 'correct' | 'ignored') => aiAgentService.reviewReply(agentId, item.messageId, { verdict }),
    onSuccess: (_res, verdict) => afterSave(verdict === 'correct' ? 'Ditandai benar' : 'Diabaikan', true, review?.verdict === 'wrong'),
    onError: fail('Gagal menyimpan penilaian'),
  });

  const save = useMutation({
    mutationFn: () => aiAgentService.reviewReply(agentId, item.messageId, {
      verdict: 'wrong',
      reason,
      target,
      note: note.trim() || undefined,
      question: question.trim() || undefined,
      correctAnswer: answer.trim() || undefined,
    }),
    onSuccess: res => afterSave(
      !res.knowledgeId ? 'Ditandai keliru' : target === 'instruction' ? 'Aturan ditambahkan ke dokumen instruksi' : 'Jawaban disimpan ke Q&A',
      true,
      true,
    ),
    onError: fail('Gagal menyimpan koreksi'),
  });

  const suggest = useMutation({
    mutationFn: () => aiAgentService.testResponse({
      agentId,
      useKnowledge: true,
      ...input,
      correction: { wrongAnswer: item.answer, reason, note: note.trim() || undefined, mode: target === 'instruction' ? 'rule' : 'answer' },
    }),
    onSuccess: res => { setAnswer(res.reply.trim()); setRetest(null); },
    onError: fail('Gagal membuat saran'),
  });

  const draftKnowledge = () => {
    const text = answer.trim();
    if (!text) return [];
    return target === 'instruction'
      ? [{ title: 'Koreksi dari evaluasi (aturan wajib)', content: text }]
      : [{ title: (question.trim() || item.question || 'Koreksi').slice(0, 190), content: `Pertanyaan: ${question.trim() || item.question}\nJawaban: ${text}` }];
  };
  const test = useMutation({
    mutationFn: () => aiAgentService.testResponse({
      agentId,
      useKnowledge: true,
      ...input,
      extraKnowledge: draftKnowledge(),
      excludeKnowledgeId: review?.target !== 'instruction' ? review?.knowledgeId ?? undefined : undefined,
    }),
    onSuccess: res => setRetest(res.reply),
    onError: fail('Uji ulang gagal'),
  });

  const busy = mark.isPending || save.isPending;
  const targetMeta = TARGETS.find(t => t.id === target)!;

  return (
    <div className="space-y-4">
      {/* Info */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
        <span className="text-sm font-semibold text-gray-900">{item.contactName ?? 'Pelanggan'}</span>
        <span>· {formatTime(item.sentAt)}</span>
        {item.version !== null && <span>· versi {item.version}</span>}
        {item.flags.map(f => (
          <span key={f} title={FLAG_META[f].hint} className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${FLAG_META[f].cls}`}>{FLAG_META[f].label}</span>
        ))}
        <VerdictBadge item={item} />
        <Link to={`/inbox/${item.conversationId}`} className="ml-auto inline-flex items-center gap-1 text-primary hover:underline">
          <ExternalLink className="h-3.5 w-3.5" /> Buka chat
        </Link>
      </div>

      <Thread messages={ctx?.messages} loading={loadingCtx} />
      {item.knowledge.length > 0 && (
        <p className="text-xs text-gray-400">Knowledge yang dipakai AI: {item.knowledge.join(', ')}</p>
      )}

      {/* Penilaian cepat */}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => mark.mutate('correct')} disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-green-200 bg-white px-3 py-1.5 text-xs font-medium text-green-700 hover:bg-green-50 disabled:opacity-50">
          <ThumbsUp className="h-3.5 w-3.5" /> Jawaban sudah benar
        </button>
        <button type="button" onClick={() => mark.mutate('ignored')} disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50">
          <EyeOff className="h-3.5 w-3.5" /> Abaikan
        </button>
      </div>

      {/* Perbaiki */}
      <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <BookOpenCheck className="h-4 w-4 text-primary" /> Perbaiki jawaban ini
        </p>

        <div>
          <p className="mb-1.5 text-xs text-gray-500">Apa yang keliru?</p>
          <div className="flex flex-wrap gap-1.5">
            {REASONS.map(r => (
              <button key={r.id} type="button" onClick={() => pickReason(r)} className={chipCls(reason === r.id)}>{r.label}</button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-xs text-gray-500">Simpan perbaikan sebagai</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {TARGETS.map(t => {
              const Icon = t.icon;
              const active = target === t.id;
              return (
                <button key={t.id} type="button" onClick={() => { setTarget(t.id); setTargetTouched(true); setRetest(null); }}
                  className={`flex items-start gap-2 rounded-lg border p-2.5 text-left transition ${active ? 'border-primary bg-primary/5' : 'border-gray-200 hover:border-gray-300'}`}>
                  <Icon className={`mt-0.5 h-4 w-4 flex-shrink-0 ${active ? 'text-primary' : 'text-gray-400'}`} />
                  <span>
                    <span className={`block text-xs font-semibold ${active ? 'text-primary' : 'text-gray-800'}`}>{t.label}</span>
                    <span className="block text-[11px] leading-snug text-gray-500">{t.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {target === 'qa' && (
          <label className="block text-xs text-gray-500">
            Pertanyaan pelanggan (dipakai AI untuk mengenali pertanyaan serupa)
            <input className={`${inputCls} mt-1`} value={question} onChange={e => setQuestion(e.target.value)} maxLength={190} placeholder="Mis. Berapa biaya kelas offline Pamoyanan?" />
          </label>
        )}

        <div>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-gray-500">{target === 'qa' ? 'Jawaban yang benar' : 'Aturan baru untuk AI'}</span>
            <div className="flex gap-1">
              {target === 'qa' && (
                <button type="button" onClick={() => setAnswer(item.answer)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-gray-600 hover:bg-gray-100">
                  <Copy className="h-3.5 w-3.5" /> Mulai dari jawaban AI
                </button>
              )}
              <button type="button" onClick={() => suggest.mutate()} disabled={suggest.isPending}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/5 disabled:opacity-50">
                {suggest.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                Saran AI
              </button>
            </div>
          </div>
          <textarea
            className={`${inputCls} min-h-[120px]`}
            value={answer}
            onChange={e => { setAnswer(e.target.value); setRetest(null); }}
            placeholder={target === 'qa'
              ? 'Tulis jawaban yang seharusnya dikirim. Boleh pakai *tebal* dan emoji seperti di WhatsApp.'
              : 'Mis. Jika pelanggan bertanya biaya, langsung kirim template rincian biaya, jangan diringkas.'}
          />
          <p className="mt-1 text-[11px] text-gray-400">{targetMeta.hint}</p>
        </div>

        <label className="block text-xs text-gray-500">
          Catatan internal (opsional)
          <input className={`${inputCls} mt-1`} value={note} onChange={e => setNote(e.target.value)} maxLength={1000} placeholder="Mis. harga berubah per 1 Januari" />
        </label>

        {retest !== null && (
          <div className="grid gap-2 md:grid-cols-2">
            <div className="rounded-lg border border-red-200 bg-red-50/60 p-3">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-red-600">Sebelum</p>
              <p className="whitespace-pre-wrap text-sm text-gray-800">{item.answer}</p>
            </div>
            <div className="rounded-lg border border-green-200 bg-green-50/60 p-3">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-green-700">Sesudah koreksi</p>
              <p className="whitespace-pre-wrap text-sm text-gray-800">{retest}</p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
          <button type="button" onClick={() => test.mutate()} disabled={test.isPending || !answer.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            {test.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FlaskConical className="h-3.5 w-3.5" />}
            Uji dengan koreksi
          </button>
          <button type="button" onClick={() => save.mutate()} disabled={busy}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50">
            {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {answer.trim() ? 'Simpan perbaikan & lanjut' : 'Tandai keliru & lanjut'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ReplyReviewSection({ agentId, days, flagCounts, onKnowledgeChanged }: {
  agentId: string;
  days: number;
  flagCounts?: Record<AiReplyFlag, number>;
  onKnowledgeChanged?: () => boolean | void;
}) {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<AiReplyFilter>('flagged');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['ai-evaluation-replies', agentId, days, filter, term],
    queryFn: () => aiAgentService.evaluationReplies(agentId, { days, filter, search: term || undefined, limit: 50 }),
  });
  const items = data?.items ?? [];
  const index = Math.max(0, items.findIndex(i => i.messageId === selectedId));
  const selected = items[index] ?? null;

  // Pilih item pertama saat daftar berganti dan pilihan lama tidak ada di daftar.
  useEffect(() => {
    if (items.length && !items.some(i => i.messageId === selectedId)) setSelectedId(items[0].messageId);
  }, [items, selectedId]);

  const go = (step: number) => {
    const next = items[index + step];
    if (next) setSelectedId(next.messageId);
  };

  const handleDone = (advance: boolean) => {
    // Pilih jawaban berikutnya dulu; di filter "Perlu ditinjau" jawaban yang dinilai akan hilang dari daftar.
    if (advance) {
      const next = items[index + 1] ?? items[index - 1];
      setSelectedId(next ? next.messageId : null);
    }
    qc.invalidateQueries({ queryKey: ['ai-evaluation-replies', agentId] });
    qc.invalidateQueries({ queryKey: ['ai-evaluation', agentId] });
  };

  return (
    <section className="glass-card rounded-2xl p-6">
      <div className="mb-4 flex items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-amber-50">
          <AlertTriangle className="h-5 w-5 text-amber-600" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-gray-900">Tinjau &amp; perbaiki jawaban AI</h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Pilih jawaban di kiri, lihat potongan chat aslinya, lalu perbaiki. Pakai <b>Saran AI</b> untuk draf cepat dan{' '}
            <b>Uji dengan koreksi</b> untuk melihat jawaban AI setelah diperbaiki sebelum disimpan.
          </p>
        </div>
      </div>

      {flagCounts && (
        <div className="mb-4 flex flex-wrap gap-2">
          {(Object.keys(FLAG_META) as AiReplyFlag[]).map(f => (
            <span key={f} title={FLAG_META[f].hint} className={`rounded-full border px-2.5 py-1 text-xs font-medium ${FLAG_META[f].cls}`}>
              {FLAG_META[f].label}: {flagCounts[f]}
            </span>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* Daftar */}
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap gap-1 rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs font-medium">
            {FILTERS.map(f => (
              <button key={f.id} type="button" onClick={() => setFilter(f.id)}
                className={`rounded-md px-2.5 py-1.5 transition ${filter === f.id ? 'bg-white text-primary shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                {f.label}
              </button>
            ))}
          </div>
          <form className="relative" onSubmit={e => { e.preventDefault(); setTerm(search.trim()); }}>
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
            <input className={`${inputCls} pl-8`} value={search} onChange={e => setSearch(e.target.value)}
              onBlur={() => setTerm(search.trim())} placeholder="Cari pertanyaan / jawaban…" />
          </form>

          {isLoading ? (
            <div className="py-8"><Spinner className="mx-auto h-6 w-6 text-primary" /></div>
          ) : !items.length ? (
            <p className="flex items-center gap-2 rounded-xl border border-gray-100 bg-gray-50/60 p-4 text-sm text-gray-500">
              <CheckCircle2 className="h-4 w-4 text-success" /> Tidak ada jawaban pada filter ini.
            </p>
          ) : (
            <>
              <p className="text-xs text-gray-400">
                {data && data.total > items.length ? `${items.length} terbaru dari ${data.total} jawaban` : `${items.length} jawaban`}
              </p>
              <ul className="max-h-[640px] space-y-1 overflow-y-auto pr-1">
                {items.map(item => {
                  const active = item.messageId === selected?.messageId;
                  return (
                    <li key={item.messageId}>
                      <button type="button" onClick={() => setSelectedId(item.messageId)}
                        className={`flex w-full gap-2 rounded-lg border px-3 py-2 text-left transition ${active ? 'border-primary bg-primary/5' : 'border-transparent hover:bg-gray-50'}`}>
                        <StatusDot item={item} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2 text-[11px] text-gray-400">
                            <span className="truncate font-medium text-gray-600">{item.contactName ?? 'Pelanggan'}</span>
                            <span className="flex-shrink-0">{new Date(item.sentAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}</span>
                          </span>
                          <span className="block truncate text-sm text-gray-900">{item.question || '(tanpa pertanyaan)'}</span>
                          <span className="block truncate text-xs text-gray-500">AI: {item.answer}</span>
                          {item.flags.length > 0 && (
                            <span className="mt-1 flex flex-wrap gap-1">
                              {item.flags.map(f => (
                                <span key={f} className={`rounded-full border px-1.5 text-[10px] ${FLAG_META[f].cls}`}>{FLAG_META[f].label}</span>
                              ))}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        {/* Detail */}
        <div className="min-w-0 rounded-xl border border-gray-200 bg-gray-50/60 p-4">
          {selected ? (
            <>
              <div className="mb-3 flex items-center justify-between text-xs text-gray-500">
                <span>Jawaban {index + 1} dari {items.length}</span>
                <span className="flex gap-1">
                  <button type="button" onClick={() => go(-1)} disabled={index === 0}
                    className="rounded-md border border-gray-200 bg-white p-1 hover:bg-gray-50 disabled:opacity-40" aria-label="Sebelumnya">
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button type="button" onClick={() => go(1)} disabled={index >= items.length - 1}
                    className="rounded-md border border-gray-200 bg-white p-1 hover:bg-gray-50 disabled:opacity-40" aria-label="Berikutnya">
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </span>
              </div>
              <ReviewDetail
                key={`${selected.messageId}:${selected.review?.at ?? ''}`}
                item={selected}
                agentId={agentId}
                onDone={handleDone}
                onKnowledgeChanged={onKnowledgeChanged}
              />
            </>
          ) : (
            <p className="py-16 text-center text-sm text-gray-400">Pilih jawaban di sebelah kiri untuk ditinjau.</p>
          )}
        </div>
      </div>
    </section>
  );
}
