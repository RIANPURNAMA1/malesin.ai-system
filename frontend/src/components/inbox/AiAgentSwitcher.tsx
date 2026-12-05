import { useEffect, useRef, useState } from 'react';
import { Network, ChevronDown, Check } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { aiAgentService } from '../../services/index';
import { conversationService } from '../../services/conversation.service';
import { useSocketStore } from '../../store/socket.store';
import type { AiOrchestrationState } from '../../types';

/**
 * Orkestrasi di inbox: tampilkan AI agent yang sedang menangani percakapan,
 * riwayat serah terima, dan biarkan admin menggantinya. Hanya muncul bila ada
 * lebih dari satu agent.
 */
export default function AiAgentSwitcher({ conversationId, state }: { conversationId: string; state?: AiOrchestrationState | null }) {
  const qc = useQueryClient();
  const { socket } = useSocketStore();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { data: agents = [] } = useQuery({ queryKey: ['ai-agents'], queryFn: aiAgentService.list, staleTime: 60_000 });

  useEffect(() => {
    if (!socket) return;
    const onChange = (e: { conversationId: string }) => {
      if (e.conversationId === conversationId) qc.invalidateQueries({ queryKey: ['conversation', conversationId] });
    };
    socket.on('conversation:ai-agent', onChange);
    return () => { socket.off('conversation:ai-agent', onChange); };
  }, [socket, conversationId, qc]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const change = useMutation({
    mutationFn: (agentId: string | null) => conversationService.setAiAgent(conversationId, agentId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['conversation', conversationId] });
      setOpen(false);
      toast.success('AI agent percakapan diubah');
    },
    onError: () => toast.error('Gagal mengganti AI agent'),
  });

  if (agents.length < 2) return null;
  const activeId = state?.activeAgentId ?? null;
  const label = state?.activeAgentName ?? 'Agent utama';
  const history = (state?.handoffs ?? []).slice(-3).reverse();

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)} title="AI agent yang menangani percakapan ini"
        className="inline-flex max-w-[160px] items-center gap-1.5 rounded-lg bg-gray-100 px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-200">
        <Network className="h-3.5 w-3.5 flex-shrink-0" />
        <span className="truncate">{label}</span>
        <ChevronDown className="h-3 w-3 flex-shrink-0" />
      </button>

      {open && (
        <div className="absolute right-0 z-30 mt-1 w-64 rounded-xl border border-gray-200 bg-white p-1 text-sm shadow-lg">
          <p className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-gray-400">Ditangani oleh</p>
          <button type="button" onClick={() => change.mutate(null)} disabled={change.isPending}
            className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-gray-700 hover:bg-gray-50">
            Agent utama kanal {!activeId && <Check className="h-4 w-4 text-primary" />}
          </button>
          {agents.map(a => (
            <button key={a.id} type="button" onClick={() => change.mutate(a.id)} disabled={change.isPending}
              className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-gray-700 hover:bg-gray-50">
              <span className="truncate">{a.name}{a.isActive ? '' : ' (nonaktif)'}</span>
              {activeId === a.id && <Check className="h-4 w-4 flex-shrink-0 text-primary" />}
            </button>
          ))}
          {history.length > 0 && (
            <div className="mt-1 border-t border-gray-100 px-3 py-2">
              <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-gray-400">Riwayat serah terima</p>
              {history.map(h => (
                <p key={h.at} className="text-xs text-gray-500">
                  {new Date(h.at).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}:{' '}
                  {h.fromName} → <b className="text-gray-700">{h.toName}</b>
                  <span className="block text-[11px] text-gray-400">{h.reason}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
