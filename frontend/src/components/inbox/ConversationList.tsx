import { formatDistanceToNow } from 'date-fns';
import { Search, MessageCircle, Bot, User, Clock, List } from 'lucide-react';
import { Conversation, ConversationStatus } from '../../types';
import { Avatar, Badge, Spinner } from '../ui/index';
import { useInboxStore } from '../../store/inbox.store';
import { useConversations } from '../../hooks/useConversation';

interface Props { onSelect: (id: string) => void; selectedId?: string; }

const statusTabs: { value: ConversationStatus | ''; label: string }[] = [
  { value: 'OPEN', label: 'Open' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'CLOSED', label: 'Closed' },
  { value: '', label: 'All' },
];

const handlerTabs: { value: '' | 'AI' | 'HUMAN' | 'WAITING'; label: string; icon: typeof Bot }[] = [
  { value: '', label: 'Semua', icon: List },
  { value: 'AI', label: 'Dibalas AI', icon: Bot },
  { value: 'HUMAN', label: 'Dibalas Manusia', icon: User },
  { value: 'WAITING', label: 'Belum dibalas', icon: Clock },
];

export default function ConversationList({ onSelect, selectedId }: Props) {
  const { conversations, filters, setFilters } = useInboxStore();
  const { isLoading } = useConversations({
    status: filters.status || undefined,
    search: filters.search || undefined,
    channelId: filters.channelId || undefined,
    handledBy: filters.handledBy || undefined,
  });

  return (
    <div className="flex flex-col h-full bg-white w-full min-w-0">
      <div className="px-4 py-3 lg:p-4 border-b border-gray-100">
        <h2 className="hidden lg:block font-semibold text-gray-900 mb-3">Conversations</h2>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input className="w-full pl-9 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-base lg:text-sm text-gray-700 placeholder-gray-400 focus:outline-none focus:border-primary/30 focus:ring-1 focus:ring-primary/20 transition-all"
            placeholder="Search conversations..." value={filters.search} onChange={e => setFilters({ search: e.target.value })} />
        </div>
      </div>

      <div className="flex border-b border-gray-100 px-1">
        {statusTabs.map(tab => (
          <button key={tab.value} onClick={() => setFilters({ status: tab.value as ConversationStatus | '' })}
            className={`flex-1 py-2.5 text-xs font-medium transition-colors border-b-2 ${
              filters.status === tab.value ? 'border-transparent' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
            style={filters.status === tab.value ? { color: '#0E3F96', borderBottomColor: '#0E3F96' } : undefined}>{tab.label}</button>
        ))}
      </div>

      <div className="flex gap-1.5 px-3 py-2 border-b border-gray-100 overflow-x-auto scrollbar-none">
        {handlerTabs.map(t => {
          const active = filters.handledBy === t.value;
          const Icon = t.icon;
          return (
            <button key={t.value || 'all'} onClick={() => setFilters({ handledBy: t.value })}
              className={`flex items-center gap-1 whitespace-nowrap px-3 py-1.5 lg:px-2.5 lg:py-1 rounded-full text-xs lg:text-[11px] font-medium border transition-colors ${
                active ? 'text-white border-transparent' : 'text-gray-600 bg-white border-gray-200 hover:bg-gray-50'
              }`}
              style={active ? { background: '#0E3F96' } : undefined}>
              <Icon className="w-3 h-3" />{t.label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-thin">
        {isLoading ? (
          <div className="flex items-center justify-center h-32"><Spinner /></div>
        ) : conversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-gray-400">
            <MessageCircle className="w-10 h-10 mb-2 opacity-30" />
            <p className="text-sm">No conversations</p>
          </div>
        ) : (
          conversations.map(conv => (
            <ConversationItem key={conv.id} conversation={conv} isActive={conv.id === selectedId} onClick={() => onSelect(conv.id)} />
          ))
        )}
      </div>
    </div>
  );
}

function ConversationItem({ conversation: c, isActive, onClick }: { conversation: Conversation; isActive: boolean; onClick: () => void }) {
  const unread = c._count?.messages || 0;
  const isTyping = useInboxStore((s) => s.typing[c.id]);
  const aiReplying = useInboxStore((s) => s.aiReplying[c.id]);
  const replyBy = c.lastReplyBy ?? c.handledBy ?? null;
  const displayPhone = ((c.contact as any).metadata?.whatsappId as string || c.contact.phone || '').replace(/@(c\.us|s\.whatsapp\.net|lid|g\.us|broadcast)$/, '');
  const hasName = /\p{L}/u.test(c.contact.name) && c.contact.name !== displayPhone;

  return (
    <div onClick={onClick} className={`flex items-start gap-3 px-4 py-3 cursor-pointer transition-colors border-b border-gray-50 ${
      isActive ? 'border-l-2' : 'hover:bg-gray-50'
    }`}
    style={isActive ? { background: 'rgba(14, 63, 150, 0.05)', borderLeftColor: '#0E3F96' } : undefined}>
      <div className="relative flex-shrink-0 mt-0.5">
        <Avatar name={hasName ? c.contact.name : displayPhone} size="md" />
        {c.channel.type === 'WHATSAPP' && (
          <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 bg-success rounded-full flex items-center justify-center">
            <MessageCircle className="w-2.5 h-2.5 text-white" />
          </span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between mb-0.5">
          <span className="text-sm font-medium text-gray-900 truncate">{hasName ? c.contact.name : displayPhone}</span>
          <span className="text-xs text-gray-400 flex-shrink-0 ml-1">
            {c.lastMessageAt ? formatDistanceToNow(new Date(c.lastMessageAt), { addSuffix: false }) : ''}
          </span>
        </div>
        {hasName && (
          <div className="flex items-center gap-2 mb-0.5">
            <span className="text-[11px] text-gray-400 font-mono truncate">{displayPhone}</span>
          </div>
        )}
        <div className="flex items-center justify-between">
          {aiReplying ? (
            <p className="flex items-center gap-1.5 text-xs font-medium text-blue-600 truncate">
              <Bot className="w-3.5 h-3.5 flex-shrink-0" />
              <span>AI sedang mengetik</span>
              <span className="flex items-end gap-0.5 h-3" aria-hidden>
                {[0, 1, 2].map(i => (
                  <span key={i} className="w-1 h-1 rounded-full bg-blue-500 animate-bounce" style={{ animationDelay: `${i * 150}ms`, animationDuration: '0.9s' }} />
                ))}
              </span>
            </p>
          ) : (
            <p className={`text-xs truncate ${isTyping ? 'text-primary font-medium' : 'text-gray-500'}`}>
              {isTyping ? 'typing…' : (c.lastMessage || 'No messages yet')}
            </p>
          )}
          {unread > 0 && <span className="ml-1 flex-shrink-0 w-5 h-5 bg-primary text-white text-xs rounded-full flex items-center justify-center font-medium">{unread > 9 ? '9+' : unread}</span>}
        </div>
        {replyBy && (
          <span className={`inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
            replyBy === 'AI' ? 'bg-blue-50 text-blue-700' : 'bg-amber-50 text-amber-700'
          } ${aiReplying && replyBy === 'AI' ? 'animate-pulse' : ''}`}>
            {replyBy === 'AI' ? <Bot className="w-3 h-3" /> : <User className="w-3 h-3" />}
            {replyBy === 'AI' ? 'Dibalas AI' : 'Dibalas manusia'}
          </span>
        )}
        {c.labels.length > 0 && (
          <div className="flex gap-1 mt-1 flex-wrap">
            {c.labels.slice(0, 2).map(({ label }) => <Badge key={label.id} label={label.name} color={label.color} />)}
          </div>
        )}
      </div>
    </div>
  );
}
