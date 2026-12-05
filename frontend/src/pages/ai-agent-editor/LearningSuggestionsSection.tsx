import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { GraduationCap, Check, X, ExternalLink, CheckCircle2, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { aiAgentService } from '../../services/index';
import { Spinner } from '../../components/ui/index';
import type { AiLearningStatus, AiLearningSuggestion } from '../../types';

const TABS: { id: AiLearningStatus; label: string }[] = [
  { id: 'PENDING', label: 'Menunggu' },
  { id: 'APPROVED', label: 'Disetujui' },
  { id: 'DISMISSED', label: 'Diabaikan' },
];

const inputCls = 'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

function SuggestionCard({ item, agentId, onDone }: { item: AiLearningSuggestion; agentId: string; onDone: () => void }) {
  const [question, setQuestion] = useState(item.question);
  const [answer, setAnswer] = useState(item.answer);
  const pending = item.status === 'PENDING';

  const approve = useMutation({
    mutationFn: () => aiAgentService.approveSuggestion(agentId, item.id, { question: question.trim(), answer: answer.trim() }),
    onSuccess: () => { toast.success('Disimpan ke Basis pengetahuan'); onDone(); },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal menyimpan'),
  });
  const dismiss = useMutation({
    mutationFn: () => aiAgentService.dismissSuggestion(agentId, item.id),
    onSuccess: () => { toast.success('Saran diabaikan'); onDone(); },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal mengabaikan'),
  });
  const busy = approve.isPending || dismiss.isPending;

  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-2 text-xs text-gray-400">
        <span className="truncate font-medium text-gray-600">{item.contactName ?? 'Pelanggan'}</span>
        <span className="flex flex-shrink-0 items-center gap-3">
          {new Date(item.createdAt).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
          <Link to={`/inbox/${item.conversationId}`} className="flex items-center gap-1 text-primary hover:underline">
            Lihat chat <ExternalLink className="h-3 w-3" />
          </Link>
        </span>
      </div>

      <label className="mb-1 block text-xs font-medium text-gray-500">Pertanyaan pelanggan</label>
      {pending ? (
        <textarea className={inputCls} rows={2} value={question} onChange={e => setQuestion(e.target.value)} />
      ) : (
        <p className="whitespace-pre-wrap text-sm text-gray-900">{item.question}</p>
      )}

      <label className="mb-1 mt-3 block text-xs font-medium text-gray-500">Jawaban admin</label>
      {pending ? (
        <textarea className={inputCls} rows={4} value={answer} onChange={e => setAnswer(e.target.value)} />
      ) : (
        <p className="whitespace-pre-wrap text-sm text-gray-700">{item.answer}</p>
      )}

      {pending && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <p className="mr-auto text-xs text-gray-400">Hapus nama, nominal khusus, atau info pribadi sebelum disetujui.</p>
          <button type="button" disabled={busy} onClick={() => dismiss.mutate()}
            className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50">
            {dismiss.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />} Abaikan
          </button>
          <button type="button" disabled={busy || !question.trim() || !answer.trim()} onClick={() => approve.mutate()}
            className="flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-primary/90 disabled:opacity-50">
            {approve.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Setujui &amp; ajarkan ke AI
          </button>
        </div>
      )}
    </li>
  );
}

/** Saran Q&A dari balasan admin manusia: admin menyetujui sebelum dipakai AI. */
export default function LearningSuggestionsSection({ agentId, onKnowledgeChanged }: {
  agentId: string;
  onKnowledgeChanged?: () => boolean | void;
}) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<AiLearningStatus>('PENDING');

  const { data, isLoading } = useQuery({
    queryKey: ['ai-learning', agentId, status],
    queryFn: () => aiAgentService.learningSuggestions(agentId, { status, limit: 50 }),
  });
  const items = data?.items ?? [];

  const handleDone = () => {
    qc.invalidateQueries({ queryKey: ['ai-learning', agentId] });
    onKnowledgeChanged?.();
  };

  return (
    <section className="glass-card rounded-2xl p-6">
      <div className="mb-4 flex items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <GraduationCap className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
            Belajar dari balasan admin
            {!!data?.pending && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">{data.pending} baru</span>}
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Setiap balasan admin manusia ke pelanggan dicatat sebagai saran tanya-jawab. Periksa dan rapikan, lalu klik{' '}
            <b>Setujui</b> supaya masuk Basis pengetahuan dan dipakai AI untuk pertanyaan serupa.
          </p>
        </div>
      </div>

      <div className="mb-4 inline-flex gap-1 rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs font-medium">
        {TABS.map(t => (
          <button key={t.id} type="button" onClick={() => setStatus(t.id)}
            className={`rounded-md px-2.5 py-1.5 transition ${status === t.id ? 'bg-white text-primary shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
            {t.label}{t.id === 'PENDING' && data?.pending ? ` (${data.pending})` : ''}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="py-8"><Spinner className="mx-auto h-6 w-6 text-primary" /></div>
      ) : !items.length ? (
        <p className="flex items-center gap-2 rounded-xl border border-gray-100 bg-gray-50/60 p-4 text-sm text-gray-500">
          <CheckCircle2 className="h-4 w-4 text-success" />
          {status === 'PENDING' ? 'Belum ada saran baru dari balasan admin.' : 'Tidak ada data.'}
        </p>
      ) : (
        <>
          {data && data.total > items.length && (
            <p className="mb-2 text-xs text-gray-400">{items.length} terbaru dari {data.total} saran</p>
          )}
          <ul className="max-h-[720px] space-y-3 overflow-y-auto pr-1">
            {items.map(item => (
              <SuggestionCard key={`${item.id}:${item.status}`} item={item} agentId={agentId} onDone={handleDone} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
