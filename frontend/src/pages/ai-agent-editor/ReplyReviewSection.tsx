import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, ThumbsUp, ThumbsDown, ExternalLink, Search, BookOpenCheck, FlaskConical, X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { aiAgentService } from '../../services/index';
import { Spinner } from '../../components/ui/index';
import type { AiReplyFilter, AiReplyFlag, AiReplyItem, AiWrongReason } from '../../types';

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
  { id: 'all', label: 'Semua balasan' },
  { id: 'wrong', label: 'Keliru' },
  { id: 'corrected', label: 'Sudah dikoreksi' },
  { id: 'correct', label: 'Benar' },
];

const REASONS: { id: AiWrongReason; label: string }[] = [
  { id: 'wrong-info', label: 'Informasi salah' },
  { id: 'outdated', label: 'Informasi kedaluwarsa' },
  { id: 'incomplete', label: 'Jawaban kurang lengkap' },
  { id: 'off-topic', label: 'Tidak nyambung dengan pertanyaan' },
  { id: 'tone', label: 'Gaya bahasa kurang tepat' },
  { id: 'other', label: 'Lainnya' },
];

const inputCls = 'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

function VerdictBadge({ item }: { item: AiReplyItem }) {
  const r = item.review;
  if (!r || r.verdict === 'ignored') {
    return r ? <span className="rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] text-gray-500">Diabaikan</span> : null;
  }
  if (r.verdict === 'correct') {
    return <span className="rounded-full border border-green-200 bg-green-50 px-2 py-0.5 text-[11px] font-medium text-green-700">Benar</span>;
  }
  return (
    <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">
      Keliru{r.knowledgeId ? ' · sudah dikoreksi ke knowledge' : ''}
    </span>
  );
}

function ReplyCard({ item, agentId, onChanged }: { item: AiReplyItem; agentId: string; onChanged: () => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState(item.question ?? '');
  const [correctAnswer, setCorrectAnswer] = useState(item.review?.correctAnswer ?? '');
  const [reason, setReason] = useState<AiWrongReason>(item.review?.reason ?? 'wrong-info');
  const [note, setNote] = useState(item.review?.note ?? '');
  const [retest, setRetest] = useState<string | null>(null);

  const done = (message: string) => {
    toast.success(message);
    onChanged();
    qc.invalidateQueries({ queryKey: ['ai-knowledge', agentId] });
  };
  const fail = (err: any) => toast.error(err?.response?.data?.message || 'Gagal menyimpan penilaian');

  const mark = useMutation({
    mutationFn: (verdict: 'correct' | 'ignored') => aiAgentService.reviewReply(agentId, item.messageId, { verdict }),
    onSuccess: () => done('Penilaian disimpan'),
    onError: fail,
  });
  const save = useMutation({
    mutationFn: () => aiAgentService.reviewReply(agentId, item.messageId, {
      verdict: 'wrong',
      reason,
      note: note.trim() || undefined,
      question: question.trim() || undefined,
      correctAnswer: correctAnswer.trim() || undefined,
    }),
    onSuccess: res => {
      setOpen(false);
      done(res.knowledgeId ? 'Koreksi disimpan ke Basis pengetahuan' : 'Ditandai keliru');
    },
    onError: fail,
  });
  const test = useMutation({
    mutationFn: () => aiAgentService.testResponse({ agentId, message: question.trim() || item.question || '', useKnowledge: true }),
    onSuccess: res => setRetest(res.reply),
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Uji ulang gagal'),
  });

  const verdict = item.review?.verdict;
  const hasCorrection = Boolean(item.review?.knowledgeId);

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
        <span className="font-medium text-gray-700">{item.contactName ?? 'Pelanggan'}</span>
        <span>· {new Date(item.sentAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</span>
        {item.version !== null && <span>· versi {item.version}</span>}
        <div className="flex flex-wrap gap-1">
          {item.flags.map(f => (
            <span key={f} title={FLAG_META[f].hint} className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${FLAG_META[f].cls}`}>{FLAG_META[f].label}</span>
          ))}
          <VerdictBadge item={item} />
        </div>
      </div>

      {item.question && (
        <p className="text-sm text-gray-700"><span className="font-medium text-gray-500">Pelanggan: </span>{item.question}</p>
      )}
      <p className="mt-1 whitespace-pre-wrap rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-800"><span className="font-medium text-gray-500">AI: </span>{item.answer}</p>
      {item.customerReply && (
        <p className="mt-1 text-sm text-gray-700"><span className="font-medium text-gray-500">Balasan pelanggan: </span>{item.customerReply}</p>
      )}
      {item.knowledge.length > 0 && (
        <p className="mt-1 text-xs text-gray-400">Knowledge dipakai: {item.knowledge.join(', ')}</p>
      )}
      {verdict === 'wrong' && item.review?.correctAnswer && !open && (
        <p className="mt-2 whitespace-pre-wrap rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">
          <span className="font-medium">Jawaban yang benar: </span>{item.review.correctAnswer}
        </p>
      )}

      {!open && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => mark.mutate('correct')} disabled={mark.isPending || verdict === 'correct'}
            className="inline-flex items-center gap-1 rounded-lg border border-green-200 px-3 py-1.5 text-xs text-green-700 hover:bg-green-50 disabled:opacity-50">
            <ThumbsUp className="h-3.5 w-3.5" /> Jawaban benar
          </button>
          <button type="button" onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50">
            <ThumbsDown className="h-3.5 w-3.5" /> {hasCorrection ? 'Ubah koreksi' : 'Keliru / koreksi'}
          </button>
          {!item.review && (
            <button type="button" onClick={() => mark.mutate('ignored')} disabled={mark.isPending}
              className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50">
              <CheckCircle2 className="h-3.5 w-3.5" /> Abaikan
            </button>
          )}
          <Link to={`/inbox/${item.conversationId}`} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50">
            <ExternalLink className="h-3.5 w-3.5" /> Buka chat
          </Link>
          {hasCorrection && (
            <button type="button" onClick={() => test.mutate()} disabled={test.isPending || !item.question}
              className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50">
              <FlaskConical className="h-3.5 w-3.5" /> {test.isPending ? 'Menguji…' : 'Uji ulang'}
            </button>
          )}
        </div>
      )}

      {retest !== null && !open && (
        <p className="mt-2 whitespace-pre-wrap rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
          <span className="font-medium">Jawaban AI sekarang: </span>{retest}
        </p>
      )}

      {open && (
        <div className="mt-3 space-y-3 rounded-xl border border-red-100 bg-red-50/40 p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="flex items-center gap-1.5 text-sm font-medium text-gray-800">
              <BookOpenCheck className="h-4 w-4 text-primary" /> Koreksi jawaban
            </p>
            <button type="button" onClick={() => setOpen(false)} className="text-gray-400 hover:text-gray-600" aria-label="Tutup">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs text-gray-600">
              Apa yang keliru?
              <select className={`${inputCls} mt-1`} value={reason} onChange={e => setReason(e.target.value as AiWrongReason)}>
                {REASONS.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </label>
            <label className="block text-xs text-gray-600">
              Pertanyaan (judul Q&A)
              <input className={`${inputCls} mt-1`} value={question} onChange={e => setQuestion(e.target.value)} placeholder="Pertanyaan pelanggan" maxLength={190} />
            </label>
          </div>
          <label className="block text-xs text-gray-600">
            Jawaban yang benar
            <textarea className={`${inputCls} mt-1 min-h-[96px]`} value={correctAnswer} onChange={e => setCorrectAnswer(e.target.value)}
              placeholder="Tulis jawaban yang seharusnya. Akan disimpan ke Basis pengetahuan sebagai Q&A dan dipakai AI di percakapan berikutnya." />
          </label>
          <label className="block text-xs text-gray-600">
            Catatan internal (opsional)
            <input className={`${inputCls} mt-1`} value={note} onChange={e => setNote(e.target.value)} placeholder="Mis. harga berubah per 1 Januari" maxLength={1000} />
          </label>
          {retest !== null && (
            <p className="whitespace-pre-wrap rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
              <span className="font-medium">Jawaban AI sekarang: </span>{retest}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => save.mutate()} disabled={save.isPending}
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50">
              {save.isPending ? 'Menyimpan…' : correctAnswer.trim() ? 'Simpan koreksi ke knowledge' : 'Tandai keliru saja'}
            </button>
            <button type="button" onClick={() => setOpen(false)}
              className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50">Batal</button>
          </div>
          {!correctAnswer.trim() && (
            <p className="text-[11px] text-gray-400">Tanpa jawaban yang benar, Basis pengetahuan tidak berubah — hanya dicatat sebagai keliru.</p>
          )}
        </div>
      )}
    </div>
  );
}

export default function ReplyReviewSection({ agentId, days, flagCounts }: {
  agentId: string;
  days: number;
  flagCounts?: Record<AiReplyFlag, number>;
}) {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<AiReplyFilter>('flagged');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['ai-evaluation-replies', agentId, days, filter, term],
    queryFn: () => aiAgentService.evaluationReplies(agentId, { days, filter, search: term || undefined, limit: 30 }),
  });
  const refresh = () => {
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
          <h2 className="text-base font-semibold text-gray-900">Tinjau &amp; koreksi jawaban AI</h2>
          <p className="mt-1 max-w-xl text-sm text-gray-500">
            Jawaban AI keliru? Klik <b>Keliru / koreksi</b>, tulis jawaban yang benar, dan koreksi langsung masuk ke Basis pengetahuan (Q&amp;A)
            sehingga AI memakainya di percakapan berikutnya.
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

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs font-medium">
          {FILTERS.map(f => (
            <button key={f.id} type="button" onClick={() => setFilter(f.id)}
              className={`rounded-md px-3 py-1.5 transition ${filter === f.id ? 'bg-white text-primary shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
              {f.label}
            </button>
          ))}
        </div>
        <form className="relative ml-auto w-full sm:w-64" onSubmit={e => { e.preventDefault(); setTerm(search.trim()); }}>
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
          <input className={`${inputCls} pl-8`} value={search} onChange={e => setSearch(e.target.value)}
            onBlur={() => setTerm(search.trim())} placeholder="Cari pertanyaan / jawaban…" />
        </form>
      </div>

      {isLoading ? (
        <div className="py-8"><Spinner className="mx-auto h-6 w-6 text-primary" /></div>
      ) : !data?.items.length ? (
        <p className="flex items-center gap-2 rounded-xl border border-gray-100 bg-gray-50/60 p-4 text-sm text-gray-500">
          <CheckCircle2 className="h-4 w-4 text-success" /> Tidak ada jawaban pada filter ini.
        </p>
      ) : (
        <div className="space-y-3">
          {data.total > data.items.length && (
            <p className="text-xs text-gray-400">Menampilkan {data.items.length} terbaru dari {data.total} jawaban. Persempit dengan filter atau pencarian.</p>
          )}
          {data.items.map(item => (
            <ReplyCard key={`${item.messageId}:${item.review?.at ?? ''}`} item={item} agentId={agentId} onChanged={refresh} />
          ))}
        </div>
      )}
    </section>
  );
}
