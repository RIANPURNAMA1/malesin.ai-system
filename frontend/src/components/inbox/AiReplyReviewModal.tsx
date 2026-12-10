import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X, Bot } from 'lucide-react';
import { aiAgentService } from '../../services/index';
import { Spinner } from '../ui/index';
import { ReviewDetail } from '../../pages/ai-agent-editor/ReplyReviewSection';

/** Nilai / koreksi satu balasan AI langsung dari jendela chat. */
export default function AiReplyReviewModal({ agentId, messageId, conversationId, onClose }: {
  agentId: string;
  messageId: string;
  conversationId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { data: item, isLoading, error } = useQuery({
    queryKey: ['ai-eval-reply', agentId, messageId],
    queryFn: () => aiAgentService.evaluationReply(agentId, messageId),
    retry: false,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleDone = () => {
    qc.invalidateQueries({ queryKey: ['messages', conversationId] });
    qc.invalidateQueries({ queryKey: ['ai-eval-reply', agentId] });
    qc.invalidateQueries({ queryKey: ['ai-evaluation-replies', agentId] });
    qc.invalidateQueries({ queryKey: ['ai-evaluation', agentId] });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8" onClick={onClose}>
      <div className="w-full max-w-2xl rounded-2xl bg-white shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
            <Bot className="h-4 w-4 text-primary" /> Evaluasi balasan AI
          </p>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="p-5">
          {isLoading ? (
            <div className="py-10"><Spinner className="mx-auto h-6 w-6 text-primary" /></div>
          ) : !item ? (
            <p className="py-6 text-center text-sm text-gray-500">
              {(error as any)?.response?.data?.message || 'Balasan AI ini tidak bisa dinilai.'}
            </p>
          ) : (
            <ReviewDetail item={item} agentId={agentId} onDone={handleDone} />
          )}
        </div>
      </div>
    </div>
  );
}
