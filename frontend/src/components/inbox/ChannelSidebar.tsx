import { Inbox } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { channelService } from '../../services/index';
import { Channel } from '../../types';
import { useInboxStore } from '../../store/inbox.store';
import BrandLogo, { brandName } from '../BrandLogo';

interface Item { id: string; name: string; type: string | null; count: number }

/** Kanal yang tampil di Inbox, diawali "Semua kanal" (id kosong = tanpa filter). */
function useChannelItems() {
  const { data, isLoading } = useQuery({ queryKey: ['channels'], queryFn: channelService.list });
  const { filters, setFilters } = useInboxStore();
  const channels: Item[] = (Array.isArray(data) ? (data as Channel[]) : [])
    .filter(ch => ch.metadata?.hideFromInbox !== true)
    .map(ch => ({ id: ch.id, name: ch.name, type: ch.type, count: ch._count?.conversations ?? 0 }));
  const all: Item = { id: '', name: 'Semua kanal', type: null, count: channels.reduce((n, c) => n + c.count, 0) };
  return { all, channels, isLoading, activeId: filters.channelId ?? '', select: (id: string) => setFilters({ channelId: id }) };
}

const nf = (n: number) => n.toLocaleString('id-ID');

function ItemIcon({ item, size }: { item: Item; size: number }) {
  if (item.type) return <BrandLogo type={item.type} size={size} />;
  return (
    <span className="flex flex-shrink-0 items-center justify-center bg-primary text-white" style={{ width: size, height: size, borderRadius: Math.round(size * 0.28) }}>
      <Inbox size={Math.round(size * 0.56)} />
    </span>
  );
}

/** Panel kanal di kiri Inbox (desktop). */
export default function ChannelSidebar() {
  const { all, channels, isLoading, activeId, select } = useChannelItems();

  const row = (item: Item) => {
    const active = activeId === item.id;
    return (
      <button key={item.id} onClick={() => select(item.id)} aria-pressed={active} title={item.name}
        className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
          active ? 'bg-primary/10' : 'hover:bg-gray-100'
        }`}>
        <ItemIcon item={item} size={32} />
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm ${active ? 'font-semibold text-primary' : 'font-medium text-gray-800'}`}>{item.name}</span>
          <span className="block truncate text-xs text-gray-500">{item.type ? brandName(item.type) : `${channels.length} kanal`}</span>
        </span>
        <span className={`flex-shrink-0 text-xs tabular-nums ${active ? 'font-semibold text-primary' : 'text-gray-500'}`} title={`${nf(item.count)} percakapan`}>{nf(item.count)}</span>
      </button>
    );
  };

  return (
    <nav aria-label="Kanal" className="flex h-full w-[240px] flex-shrink-0 flex-col border-r border-gray-200 bg-white">
      <h2 className="px-5 pb-2 pt-4 text-sm font-semibold text-gray-900">Kanal</h2>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-3 scrollbar-thin">
        {isLoading ? (
          [0, 1, 2].map(i => (
            <div key={i} className="flex animate-pulse items-center gap-3 px-2.5 py-2">
              <span className="h-8 w-8 rounded-lg bg-gray-100" /><span className="h-3 flex-1 rounded bg-gray-100" />
            </div>
          ))
        ) : (
          <>
            {row(all)}
            {channels.length > 0 && <div className="!my-2 mx-2.5 border-t border-gray-100" />}
            {channels.map(row)}
          </>
        )}
      </div>
    </nav>
  );
}

/** Versi HP: deretan pilihan kanal yang bisa digeser. */
export function ChannelBar() {
  const { all, channels, activeId, select } = useChannelItems();
  return (
    <nav aria-label="Kanal" className="flex flex-shrink-0 items-center gap-2 overflow-x-auto border-b border-gray-200 bg-white px-3 py-2 scrollbar-none">
      {[all, ...channels].map(item => {
        const active = activeId === item.id;
        return (
          <button key={item.id} onClick={() => select(item.id)} aria-pressed={active}
            className={`flex flex-shrink-0 items-center gap-2 whitespace-nowrap rounded-full border py-1.5 pl-2 pr-3 text-xs transition-colors ${
              active ? 'border-primary/30 bg-primary/10 font-semibold text-primary' : 'border-gray-200 font-medium text-gray-700'
            }`}>
            <ItemIcon item={item} size={22} />
            <span className="max-w-[160px] truncate">{item.name}</span>
            <span className={`tabular-nums ${active ? '' : 'text-gray-500'}`}>{nf(item.count)}</span>
          </button>
        );
      })}
    </nav>
  );
}
