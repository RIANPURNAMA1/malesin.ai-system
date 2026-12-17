import { useState, useRef, useEffect } from 'react';
import ChatMenu from './ChatMenu';
import AiPauseControl from './AiPauseControl';
import AiAgentSwitcher from './AiAgentSwitcher';
import AiReplyReviewModal from './AiReplyReviewModal';
import { useAuthStore } from '../../store/auth.store';
import { Send, Paperclip, CheckCheck, Check, Clock, X, UserPlus, ChevronDown, ChevronLeft, Bot, Loader2, MessageSquareOff, ThumbsUp, AlertTriangle, PencilLine } from 'lucide-react';
import { format } from 'date-fns';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { conversationService } from '../../services/conversation.service';
import { messageService } from '../../services/index';
import { useInboxStore } from '../../store/inbox.store';
import { useMessages, useSendMessage, useUpdateStatus, useConversation } from '../../hooks/useConversation';
import { Avatar, Spinner } from '../ui/index';
import { Message, Conversation } from '../../types';
import { useSocketStore } from '../../store/socket.store';
import { useNotificationStore } from '../../store/notification.store';

interface Props { conversationId: string; onOpenDetail: () => void; onBack?: () => void; }

export default function ChatWindow({ conversationId, onOpenDetail, onBack }: Props) {
  const { messages, typing, prependMessages } = useInboxStore();
  const { socket } = useSocketStore();
  const messagesQuery = useMessages(conversationId);
  const { isLoading: loadingMsgs } = messagesQuery;
  const { data: conversation } = useConversation(conversationId);
  const sendMutation = useSendMessage(conversationId);
  const updateStatus = useUpdateStatus(conversationId);
  const [text, setText] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const convMessages = messages[conversationId] || [];
  const isTyping = !!typing[conversationId];
  const aiReplying = useInboxStore((s) => !!s.aiReplying[conversationId]);

  // Halaman 1 = pesan terbaru. Halaman berikutnya dimuat saat user scroll ke
  // atas supaya seluruh riwayat (termasuk yang dikirim dari HP) bisa dilihat.
  const [loadedPage, setLoadedPage] = useState(1);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadingOlderRef = useRef(false);
  const skipAutoScroll = useRef(false);
  const totalMessages = messagesQuery.data?.pagination?.total ?? 0;
  const hasOlder = totalMessages > 0 && convMessages.length < totalMessages;

  useEffect(() => {
    setLoadedPage(1);
    setLoadingOlder(false);
    loadingOlderRef.current = false;
    skipAutoScroll.current = false;
  }, [conversationId]);

  const loadOlderMessages = async () => {
    if (loadingOlderRef.current || !hasOlder) return;
    const el = scrollRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const res = await messageService.list(conversationId, loadedPage + 1, 50);
      skipAutoScroll.current = true;
      prependMessages(conversationId, res.data);
      setLoadedPage(p => p + 1);
      // Pertahankan posisi baca setelah pesan lama disisipkan di atas.
      requestAnimationFrame(() => {
        if (!el) return;
        el.scrollTop = prevTop + (el.scrollHeight - prevHeight);
      });
    } catch {
      toast.error('Gagal memuat pesan sebelumnya');
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || el.scrollTop > 80) return;
    void loadOlderMessages();
  };

  // Chat yang sedang dibuka → notifikasinya dianggap sudah dibaca.
  const markNotifRead = useNotificationStore(s => s.markConversationRead);
  useEffect(() => { markNotifRead(conversationId); }, [conversationId, convMessages.length, markNotifRead]);

  useEffect(() => { socket?.emit('conversation:join', conversationId); return () => { socket?.emit('conversation:leave', conversationId); }; }, [conversationId, socket]);

  // --- Human takeover: status AI per percakapan ---
  const qc = useQueryClient();
  const lastTypingEmit = useRef(0);
  useEffect(() => {
    if (!socket) return;
    const onAiStatus = (e: { conversationId: string }) => {
      if (e.conversationId === conversationId) qc.invalidateQueries({ queryKey: ['conversation', conversationId] });
    };
    socket.on('conversation:ai-status', onAiStatus);
    return () => { socket.off('conversation:ai-status', onAiStatus); };
  }, [socket, conversationId]);
  // Agen mengetik → beri tahu server (maks. tiap 3 detik) supaya AI berhenti membalas.
  const handleTextChange = (value: string) => {
    setText(value);
    const now = Date.now();
    if (value.trim() && now - lastTypingEmit.current > 3000) {
      lastTypingEmit.current = now;
      socket?.emit('typing:start', { conversationId });
    }
  };
  useEffect(() => {
    // Jangan lompat ke bawah saat pesan lama baru disisipkan di atas.
    if (skipAutoScroll.current) { skipAutoScroll.current = false; return; }
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [convMessages.length, isTyping, aiReplying]);

  const handleSend = async () => {
    if (!text.trim()) return; const content = text.trim(); setText('');
    try { await sendMutation.mutateAsync({ type: 'TEXT', content }); } catch { setText(content); }
  };
  const handleKeyDown = (e: React.KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } };

  if (!conversation) return <div className="flex-1 flex items-center justify-center bg-gray-50"><Spinner /></div>;
  const conv = conversation as Conversation;
  const contactAiDisabled = (conv.contact as any).metadata?.aiDisabled === true;

  return (
    <div className="flex-1 flex flex-col bg-gray-50 min-w-0">
      <div className="h-16 bg-white border-b border-gray-200 flex items-center justify-between px-3 lg:px-5 flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {onBack && (
            <button onClick={onBack} className="lg:hidden p-1.5 -ml-1 text-gray-500 hover:text-gray-700 active:bg-gray-100 rounded-lg transition-colors">
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          <Avatar name={conv.contact.name} size="sm" />
          <div>
            <p className="font-semibold text-gray-900 text-sm">{conv.contact.name}</p>
            <p className="text-xs text-gray-400 font-mono">{((conv.contact as any).metadata?.whatsappId as string || conv.contact.phone || '').replace(/@(c\.us|s\.whatsapp\.net|lid|g\.us|broadcast)$/, '')} · {conv.channel.name}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!contactAiDisabled && (
            <AiAgentSwitcher conversationId={conversationId} state={(conv as any).metadata?.aiOrchestration ?? null} />
          )}
          {(() => {
            if (contactAiDisabled) {
              return (
                <span
                  title="Nomor ini dikecualikan dari AI. Ubah lewat menu ⋮ atau AI Agents → Nomor tanpa AI."
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gray-100 px-2.5 py-1.5 text-xs font-medium text-gray-600"
                >
                  <MessageSquareOff className="w-3.5 h-3.5" /> Tanpa AI
                </span>
              );
            }
            return (
              <AiPauseControl
                conversationId={conversationId}
                pausedUntil={(conv as any).metadata?.aiPausedUntil as string | null | undefined}
              />
            );
          })()}
          <StatusDropdown current={conv.status} onUpdate={s => updateStatus.mutate(s)} />
          <button onClick={onOpenDetail} className="p-2 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors"><UserPlus className="w-4 h-4" /></button>
          <ChatMenu
            conversationId={conversationId}
            contactId={conv.contact.id}
            aiDisabled={contactAiDisabled}
            phone={((conv.contact as any).metadata?.whatsappId as string || conv.contact.phone || '').replace(/@(c\.us|s\.whatsapp\.net|lid|g\.us|broadcast)$/, '')}
            onOpenDetail={onOpenDetail}
          />
        </div>
      </div>

      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto p-4 space-y-1 scrollbar-thin">
        {hasOlder && (
          <div className="flex justify-center pb-2">
            <button
              onClick={() => void loadOlderMessages()}
              disabled={loadingOlder}
              className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-500 shadow-sm hover:text-gray-700 disabled:opacity-60"
            >
              {loadingOlder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronDown className="w-3.5 h-3.5 rotate-180" />}
              Muat pesan sebelumnya
            </button>
          </div>
        )}
        {loadingMsgs ? <div className="flex justify-center mt-10"><Spinner /></div>
          : convMessages.length === 0 ? <div className="text-center text-gray-400 text-sm mt-16">No messages yet</div>
          : convMessages.map((msg, i) => <MessageBubble key={msg.id} message={msg} showDate={i === 0 || !isSameDay(convMessages[i - 1].sentAt, msg.sentAt)} />)}
        {isTyping && <TypingBubble />}
        {aiReplying && <AiTypingBubble />}
        <div ref={bottomRef} />
      </div>

      {conv.status !== 'CLOSED' ? (
        <div className="bg-white border-t border-gray-200 p-4 flex-shrink-0">
          <div className="flex items-end gap-3 bg-gray-50 rounded-xl border border-gray-200 p-2 focus-within:border-primary/30 focus-within:bg-white transition-all">
            <button className="p-1.5 text-gray-400 hover:text-gray-600 flex-shrink-0"><Paperclip className="w-5 h-5" /></button>
            <textarea value={text} onChange={e => handleTextChange(e.target.value)} onKeyDown={handleKeyDown}
              placeholder="Type a message... (Enter to send)" rows={1} style={{ maxHeight: 120 }}
              className="flex-1 bg-transparent resize-none text-sm text-gray-900 placeholder-gray-400 focus:outline-none scrollbar-thin" />
            <button onClick={handleSend} disabled={!text.trim() || sendMutation.isPending}
              className="p-2 rounded-lg flex-shrink-0 transition-all gradient-btn disabled:opacity-40">
              {sendMutation.isPending ? <Clock className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white border-t border-gray-200 p-4 flex-shrink-0 text-center">
          <p className="text-sm text-gray-500">This conversation is closed.</p>
          <button onClick={() => updateStatus.mutate('OPEN')} className="text-primary text-sm font-medium hover:underline mt-1">Reopen conversation</button>
        </div>
      )}
    </div>
  );
}

function isSameDay(a: string, b: string) { return format(new Date(a), 'yyyy-MM-dd') === format(new Date(b), 'yyyy-MM-dd'); }

/** Gelembung "AI sedang mengetik" di sisi balasan (kanan). */
function AiTypingBubble() {
  return (
    <div className="flex flex-col items-end mb-1">
      <div className="rounded-2xl rounded-br-sm px-4 py-2.5 shadow-sm flex items-center gap-2 text-white" style={{ background: '#0E3F96' }}>
        <Bot className="w-3.5 h-3.5" />
        <span className="text-xs font-medium">AI sedang mengetik</span>
        <span className="flex items-end gap-1 h-3">
          {[0, 150, 300].map((delay) => (
            <span key={delay} className="w-1.5 h-1.5 rounded-full bg-white/90 animate-bounce" style={{ animationDelay: `${delay}ms`, animationDuration: '0.9s' }} />
          ))}
        </span>
      </div>
    </div>
  );
}

function TypingBubble() {
  return (
    <div className="flex justify-start mb-1">
      <div className="bg-white border border-gray-100 rounded-2xl rounded-bl-sm px-4 py-3 shadow-sm flex items-center gap-1">
        {[0, 150, 300].map((delay) => (
          <span key={delay} className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-bounce" style={{ animationDelay: `${delay}ms` }} />
        ))}
      </div>
    </div>
  );
}

/** Label "AI" + status penilaian + tombol nilai di bawah balasan AI. */
function AiReplyTag({ message: m }: { message: Message }) {
  const isAdmin = ['OWNER', 'ADMIN'].includes(useAuthStore(s => s.user?.role) ?? '');
  const [open, setOpen] = useState(false);
  const agentId = m.metadata?.aiAgentId as string | undefined;
  const verdict = m.metadata?.aiReview?.verdict as 'correct' | 'wrong' | 'ignored' | undefined;
  return (
    <div className="mt-0.5 mr-1 flex items-center gap-1.5 text-[11px] text-gray-400">
      <Bot className="h-3 w-3" /> AI
      {verdict === 'correct' && <span className="flex items-center gap-0.5 text-green-600"><ThumbsUp className="h-3 w-3" /> Benar</span>}
      {verdict === 'wrong' && <span className="flex items-center gap-0.5 text-red-600"><AlertTriangle className="h-3 w-3" /> Dikoreksi</span>}
      {isAdmin && agentId && (
        <button type="button" onClick={() => setOpen(true)} title="Nilai atau perbaiki jawaban AI ini"
          className="flex items-center gap-0.5 rounded px-1 font-medium text-primary hover:bg-primary/5">
          <PencilLine className="h-3 w-3" /> {verdict ? 'Ubah' : 'Nilai'}
        </button>
      )}
      {open && agentId && (
        <AiReplyReviewModal agentId={agentId} messageId={m.id} conversationId={m.conversationId} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

function MessageBubble({ message: m, showDate }: { message: Message; showDate: boolean }) {
  const isOut = m.direction === 'OUTBOUND';
  const isAi = isOut && m.metadata?.source === 'AI';
  return (
    <>
      {showDate && (
        <div className="flex justify-center my-3">
          <span className="text-xs bg-white border border-gray-200 text-gray-400 rounded-full px-3 py-1">{format(new Date(m.sentAt), 'MMMM d, yyyy')}</span>
        </div>
      )}
      <div className={`flex ${isOut ? 'justify-end' : 'justify-start'} mb-1`}>
        <div className={`max-w-[72%] ${isOut ? 'items-end' : 'items-start'} flex flex-col`}>
          {m.sender && !isOut && <span className="text-xs text-gray-400 mb-1 ml-1">{m.sender.name}</span>}
          <div className={`px-4 py-2.5 rounded-2xl text-sm shadow-sm ${
            isOut ? 'text-white rounded-br-sm bg-primary' : 'bg-white text-gray-900 rounded-bl-sm border border-gray-100'
          }`}>
            {m.type === 'REACTION' ? <span className="text-2xl">{m.reactionEmoji}</span>
              : m.type === 'IMAGE' ? <div>{m.mediaUrl && <img src={m.mediaUrl} alt="image" className="max-w-xs rounded-lg mb-1" />}{m.content && <p>{m.content}</p>}</div>
              : <p className="whitespace-pre-wrap break-words leading-relaxed">{m.content || m.fileName || 'Media'}</p>}
            {/* Jam + centang di pojok kanan bawah gelembung, seperti WhatsApp */}
            <div className={`-mb-1 mt-0.5 flex items-center justify-end gap-1 ${isOut ? 'text-white/70' : 'text-gray-400'}`}>
              <span className="text-[10px] tabular-nums">{format(new Date(m.sentAt), 'HH:mm')}</span>
              {isOut && <MessageStatusIcon status={m.status} />}
            </div>
          </div>
          {isAi && <AiReplyTag message={m} />}
        </div>
      </div>
    </>
  );
}

/**
 * Centang pesan keluar (di atas gelembung biru):
 * jam = menunggu, ✓ = terkirim, ✓✓ = sampai di HP, ✓✓ biru terang = dibaca, ✕ = gagal.
 */
const STATUS_META: Record<string, { label: string; icon: React.ReactNode }> = {
  PENDING: { label: 'Mengirim…', icon: <Clock className="h-3 w-3" /> },
  SENT: { label: 'Terkirim', icon: <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> },
  DELIVERED: { label: 'Sampai', icon: <CheckCheck className="h-3.5 w-3.5" strokeWidth={2.5} /> },
  READ: { label: 'Dibaca', icon: <CheckCheck className="h-3.5 w-3.5 text-sky-300" strokeWidth={2.5} /> },
  FAILED: { label: 'Gagal terkirim', icon: <X className="h-3.5 w-3.5 rounded-full bg-white text-danger" strokeWidth={3} /> },
};

function MessageStatusIcon({ status }: { status: string }) {
  const meta = STATUS_META[status] ?? STATUS_META.PENDING;
  return (
    <span key={status} title={meta.label} aria-label={meta.label} className="inline-flex animate-fade-in">
      {meta.icon}
    </span>
  );
}

function StatusDropdown({ current, onUpdate }: { current: string; onUpdate: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const statusColors: Record<string, string> = { OPEN: 'text-green-600 bg-green-50', PENDING: 'text-yellow-600 bg-yellow-50', CLOSED: 'text-gray-600 bg-gray-100' };
  return (
    <div className="relative">
      <button onClick={() => setOpen(o => !o)} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${statusColors[current]}`}>
        <span className="capitalize">{current.toLowerCase()}</span><ChevronDown className="w-3 h-3" />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-50 w-36 py-1">
          {['OPEN', 'PENDING', 'CLOSED'].map(s => (
            <button key={s} onClick={() => { onUpdate(s); setOpen(false); }}
              className={`w-full text-left px-3 py-2 text-sm hover:bg-gray-50 transition-colors ${current === s ? 'font-medium text-primary' : 'text-gray-700'}`}>
              {s.charAt(0) + s.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
