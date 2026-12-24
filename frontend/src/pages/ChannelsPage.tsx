import { useAuthStore } from '../store/auth.store';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { channelService, whatsappUnofficialService, aiAgentService, userService } from '../services/index';
import ChannelSettingsModal, { readChannelSettings, DISTRIBUTION_LABEL } from '../components/ChannelSettingsModal';
import { Channel } from '../types';
import { Spinner } from '../components/ui/index';
import { Plus, Search, Settings as SettingsIcon, Unlink, Wifi, RefreshCw, LogOut, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useSocketStore } from '../store/socket.store';
import WhatsAppConnectModal from '../components/WhatsAppConnectModal';
import WhatsAppUnofficialConnectModal from '../components/WhatsAppUnofficialConnectModal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import TikTokConnectModal from '../components/TikTokConnectModal';
import InstagramConnectModal from '../components/InstagramConnectModal';
import CommentReplyModal from '../components/CommentReplyModal';
import MigrateChannelModal from '../components/MigrateChannelModal';
import BrandLogo, { brandName } from '../components/BrandLogo';
import AddChannelModal from '../components/AddChannelModal';

function getWaSession(ch: Channel): { status?: string; phone?: string | null; jid?: string | null } | null {
  if (!ch.sessionData) return null;
  try { return JSON.parse(ch.sessionData); } catch { return null; }
}

const platformName = brandName;

/* ------------------------------------------------------------------ */
/* Small UI helpers                                                    */
/* ------------------------------------------------------------------ */

const ICON_BTN =
  'rounded-lg border border-gray-200 bg-white p-2 text-gray-500 transition hover:bg-gray-50 disabled:opacity-50';

function Chip({ children, tone = 'default' }: { children: React.ReactNode; tone?: 'default' | 'success' }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-3 py-1 text-xs ${
        tone === 'success'
          ? 'border-green-200 bg-green-50 text-green-700'
          : 'border-gray-200 bg-white text-gray-700'
      }`}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function ChannelsPage() {
  const navigate = useNavigate();
  const socket = useSocketStore(s => s.socket);
  const qc = useQueryClient();
  // Agent hanya boleh menghubungkan WhatsApp (perangkat sendiri); pengelolaan kanal lain khusus admin.
  const isAgent = useAuthStore(st => st.user?.role) === 'AGENT';
  const openAdd = () => (isAgent ? setShowWhatsAppUnofficialModal(true) : setShowModal(true));
  const [platform, setPlatform] = useState<string>('ALL');
  const [mode, setMode] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const [showWhatsAppUnofficialModal, setShowWhatsAppUnofficialModal] = useState(false);
  const [showTikTokModal, setShowTikTokModal] = useState(false);
  const [showInstagramModal, setShowInstagramModal] = useState(false);
  const [commentDmChannel, setCommentDmChannel] = useState<Channel | null>(null);
  const [migrateChannel, setMigrateChannel] = useState<Channel | null>(null);
  const [deviceStatus, setDeviceStatus] = useState<Record<string, string>>({});
  const [settingsChannel, setSettingsChannel] = useState<Channel | null>(null);
  const [reconnectChannel, setReconnectChannel] = useState<{ id: string; name: string } | null>(null);
  const [deleteChannel, setDeleteChannel] = useState<{ id: string; name: string; type?: string; zernio?: boolean; coexistence?: boolean } | null>(null);

  const { data: channels, isLoading } = useQuery({ queryKey: ['channels'], queryFn: channelService.list });
  const { data: agentsData } = useQuery({ queryKey: ['ai-agents'], queryFn: aiAgentService.list });
  const { data: usersData } = useQuery({ queryKey: ['users'], queryFn: userService.list });
  const agentList = (Array.isArray(agentsData) ? agentsData : []) as { id: string; name: string }[];
  const userList = (Array.isArray(usersData) ? usersData : []) as { id: string; name: string }[];
  const channelList = (Array.isArray(channels) ? channels : []) as Channel[];

  // Kembali dari Zernio (WhatsApp resmi 1 klik): selesaikan pembuatan kanal.
  const [searchParams, setSearchParams] = useSearchParams();
  const zernioHandled = useRef(false);
  useEffect(() => {
    const zPlatform = searchParams.get('zernio');
    if ((zPlatform !== 'whatsapp' && zPlatform !== 'instagram') || zernioHandled.current) return;
    const zLabel = zPlatform === 'instagram' ? 'Instagram' : 'WhatsApp';
    zernioHandled.current = true;
    const accountId = searchParams.get('accountId');
    const error = searchParams.get('error');
    setSearchParams({}, { replace: true });
    if (error || !accountId) {
      toast.error(error === 'connection_cancelled' ? `Koneksi ${zLabel} dibatalkan` : `Gagal menghubungkan ${zLabel}${error ? ` (${error})` : ''}`);
      return;
    }
    channelService
      .zernioComplete({ accountId, username: searchParams.get('username') || undefined, platform: zPlatform })
      .then(() => {
        qc.invalidateQueries({ queryKey: ['channels'] });
        toast.success(`${zLabel} berhasil terhubung!`);
      })
      .catch((err: any) => toast.error(err?.response?.data?.message || `Gagal menyimpan kanal ${zLabel}`));
  }, [searchParams, setSearchParams, qc]);

  // Real-time WA Unofficial status
  useEffect(() => {
    if (!socket) return;
    const handler = ({ channelId, status }: { channelId: string; status: string }) => {
      setDeviceStatus(prev => ({ ...prev, [channelId]: status }));
    };
    socket.on('wa-unofficial:status', handler);
    return () => { socket.off('wa-unofficial:status', handler); };
  }, [socket]);

  // Fetch status tiap WA Unofficial channel
  const waUnofficialChannels = useCallback(async () => {
    if (!Array.isArray(channels)) return;
    const statusMap: Record<string, string> = {};
    await Promise.all(
      channels.filter(ch => ch.type === 'WHATSAPP_UNOFFICIAL').map(async ch => {
        try {
          const res = await whatsappUnofficialService.status(ch.id);
          statusMap[ch.id] = res.status;
        } catch { statusMap[ch.id] = 'disconnected'; }
      })
    );
    setDeviceStatus(prev => ({ ...prev, ...statusMap }));
  }, [channels]);

  useEffect(() => {
    waUnofficialChannels();
    // Polling ringan sebagai fallback kalau event socket terlewat.
    const timer = setInterval(waUnofficialChannels, 15000);
    return () => clearInterval(timer);
  }, [waUnofficialChannels]);

  const deleteMutation = useMutation({
    mutationFn: channelService.delete,
    onSuccess: () => {
      // Chat & kontak ikut terhapus: segarkan semua daftar yang menampilkannya.
      ['channels', 'conversations', 'contacts', 'conv-manage', 'conv-stats'].forEach(key => qc.invalidateQueries({ queryKey: [key] }));
      setDeleteChannel(null);
      toast.success(deleteChannel?.type && deleteChannel.type !== 'WHATSAPP_UNOFFICIAL' ? 'Kanal beserta chat & kontaknya dihapus' : 'Perangkat beserta chat & kontaknya dihapus');
    },
    onError: (e: { response?: { data?: { message?: string } } }) => toast.error(e.response?.data?.message || 'Gagal menghapus perangkat'),
  });

  const logoutMutation = useMutation({
    mutationFn: whatsappUnofficialService.logout,
    onSuccess: (_d, id) => {
      setDeviceStatus(prev => ({ ...prev, [id]: 'disconnected' }));
      toast.success('Perangkat logout. Klik "Hubungkan ulang" untuk scan QR lagi.');
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Logout failed'),
  });

  // Hitungan per platform untuk sidebar
  const platformCounts = useMemo(() => {
    const map = new Map<string, number>();
    channelList.forEach(ch => map.set(ch.type, (map.get(ch.type) ?? 0) + 1));
    return Array.from(map.entries());
  }, [channelList]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return channelList.filter(ch => {
      if (platform !== 'ALL' && ch.type !== platform) return false;
      if (mode !== 'ALL' && mode !== 'BASIC') return false; // saat ini semua kanal bermode "Dasar"
      if (q && !`${ch.name} ${platformName(ch.type)}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [channelList, platform, mode, search]);

  return (
    <div className="flex h-full flex-col bg-white">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-gray-200 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Kanal</h1>
          <p className="text-sm text-gray-500">Hubungkan sumber data untuk mendukung dasbor pelanggan Anda</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={mode}
            onChange={e => setMode(e.target.value)}
            className="h-11 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 focus:border-primary/40 focus:outline-none focus:ring-1 focus:ring-primary/20 sm:w-60"
          >
            <option value="ALL">Semua mode</option>
            <option value="BASIC">Dasar</option>
          </select>
          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Cari kanal"
              className="h-11 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder-gray-400 focus:border-primary/40 focus:outline-none focus:ring-1 focus:ring-primary/20"
            />
          </div>
          <button onClick={openAdd} className="gradient-btn h-11 flex-shrink-0 px-5 text-sm">
            <Plus className="h-4 w-4" />
            Tambah kanal
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Sidebar platform */}
        <aside className="hidden w-[250px] flex-shrink-0 overflow-y-auto border-r border-gray-200 p-3 md:block">
          <button
            onClick={() => setPlatform('ALL')}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-3 text-left text-sm transition ${
              platform === 'ALL' ? 'bg-primary/10 font-semibold text-primary' : 'text-gray-700 hover:bg-gray-50'
            }`}
          >
            Semua platform
            <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-gray-700">{channelList.length}</span>
          </button>
          <div className="mt-1 space-y-1">
            {platformCounts.map(([type, count]) => {
              const active = platform === type;
              return (
                <button
                  key={type}
                  onClick={() => setPlatform(type)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition ${
                    active ? 'bg-primary/10 font-semibold text-primary' : 'text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  <BrandLogo type={type} size={24} />
                  <span className="flex-1 truncate">{platformName(type)}</span>
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">{count}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Daftar kanal */}
        <main className="min-w-0 flex-1 overflow-y-auto scrollbar-thin bg-gray-50/40 p-4">
          {isLoading ? (
            <div className="flex justify-center py-20"><Spinner className="h-8 w-8 text-primary" /></div>
          ) : channelList.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-gray-100">
                <Wifi className="h-6 w-6 text-primary" />
              </div>
              <p className="text-lg font-semibold text-gray-900">Belum ada kanal</p>
              <p className="mb-6 mt-1 text-sm text-gray-500">Tambahkan kanal pertama Anda untuk mulai mengelola percakapan</p>
              <button onClick={openAdd} className="gradient-btn px-5 py-2.5 text-sm">
                <Plus className="h-4 w-4" />
                Tambah kanal
              </button>
            </div>
          ) : visible.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-12 text-center text-sm text-gray-500">
              Tidak ada kanal yang cocok dengan filter atau pencarian Anda.
            </div>
          ) : (
            <div className="space-y-3">
              {visible.map(ch => {
                const waSession = getWaSession(ch);
                const waStatus = deviceStatus[ch.id] || waSession?.status;
                const isOn = ch.type === 'WHATSAPP_UNOFFICIAL' ? waStatus === 'connected' : ch.isActive;

                const subtitle =
                  ch.type === 'WHATSAPP_UNOFFICIAL' ? waSession?.phone
                  : ch.type === 'TIKTOK' ? `${ch.metadata?.follower_count?.toLocaleString() || 0} followers`
                  : ch.phoneNumberId || ch.wabaId || null;

                const st = readChannelSettings(ch);
                const aiName = st.aiValue === 'off' ? 'Nonaktif'
                  : st.aiValue ? (agentList.find(a => a.id === st.aiValue)?.name ?? 'Agent dihapus')
                  : 'Otomatis';
                const agentNames = st.agentIds.map(id => userList.find(u => u.id === id)?.name).filter(Boolean);

                return (
                  <div key={ch.id} className="rounded-xl border border-gray-200 bg-white p-5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="relative flex h-10 w-10 flex-shrink-0 items-center justify-center">
                          {ch.type === 'TIKTOK' && ch.metadata?.avatar_url ? (
                            <img src={ch.metadata.avatar_url} alt="" className="h-10 w-10 rounded-full object-cover" />
                          ) : (
                            <BrandLogo type={ch.type} size={40} />
                          )}
                          <span
                            className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white ${isOn ? 'bg-success' : 'bg-gray-300'}`}
                            title={isOn ? 'Terhubung' : 'Terputus'}
                          />
                        </div>
                        <div className="min-w-0">
                          <h3 className="truncate font-semibold text-gray-900">{ch.name}</h3>
                          <p className="truncate text-xs text-gray-500">
                            {platformName(ch.type)}
                            {subtitle ? <> <span className="mx-1 text-gray-300">|</span> {subtitle}</> : null}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-shrink-0 items-center gap-2">
                        {ch.type === 'WHATSAPP_UNOFFICIAL' ? (
                          <>
                            {!isAgent && (<button
                              onClick={() => setMigrateChannel(ch)}
                              className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-600 transition hover:bg-gray-50"
                              title="Pindahkan chat, kontak, dan riwayat ke WhatsApp Business"
                            >
                              Pindahkan data
                            </button>)}
                            <button
                              onClick={() => setReconnectChannel({ id: ch.id, name: ch.name })}
                              className={ICON_BTN}
                              title="Hubungkan ulang"
                            >
                              <RefreshCw className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => logoutMutation.mutate(ch.id)}
                              disabled={logoutMutation.isPending}
                              className={`${ICON_BTN} hover:text-orange-600`}
                              title="Logout"
                            >
                              <LogOut className="h-4 w-4" />
                            </button>
                            {!isAgent && (<button
                              onClick={() => setDeleteChannel({ id: ch.id, name: ch.name })}
                              className={`${ICON_BTN} hover:text-danger`}
                              title="Hapus perangkat"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>)}
                          </>
                        ) : (
                          <>
                            {ch.type === 'INSTAGRAM' && ch.metadata?.provider === 'ZERNIO' && (
                              <button
                                onClick={() => setCommentDmChannel(ch)}
                                className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-600 transition hover:bg-gray-50"
                              >
                                Balasan Komentar
                              </button>
                            )}
                            {ch.type === 'TIKTOK' && (
                              <button
                                onClick={() => navigate(`/channels/tiktok/${ch.id}`)}
                                className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-600 transition hover:bg-gray-50"
                              >
                                Kelola
                              </button>
                            )}
                            <button
                              onClick={() => setDeleteChannel({
                                id: ch.id,
                                name: ch.name,
                                type: ch.type,
                                zernio: ch.metadata?.provider === 'ZERNIO' && !ch.metadata?.sandbox,
                              })}
                              className={`${ICON_BTN} hover:text-danger`}
                              title="Putuskan"
                            >
                              <Unlink className="h-4 w-4" />
                            </button>
                          </>
                        )}
                        {!isAgent && (<button
                          onClick={() => setSettingsChannel(ch)}
                          className="inline-flex items-center gap-1.5 px-2 py-2 text-sm font-semibold text-primary transition hover:text-primary-dark"
                        >
                          <SettingsIcon className="h-4 w-4" />
                          Pengaturan kanal
                        </button>)}
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2">
                      <Chip>Mode: Dasar</Chip>
                      <Chip>AI Agent: {aiName}</Chip>
                      <Chip>Agen: {agentNames.length ? agentNames.join(', ') : 'Belum diatur'}</Chip>
                      <Chip tone="success">Distribusi chat: {DISTRIBUTION_LABEL[st.distribution]}</Chip>
                      <Chip>Maks. percakapan: {st.maxPerAgent || 'Belum diatur'}</Chip>
                      <Chip>Agen pilihan: {st.preferredAgent ? 'Aktif' : 'Belum diatur'}</Chip>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </main>
      </div>

      {showModal && (
        <AddChannelModal
          onClose={() => setShowModal(false)}
          onSelect={id => {
            if (id === 'WHATSAPP') setShowWhatsAppModal(true);
            else if (id === 'WHATSAPP_UNOFFICIAL') setShowWhatsAppUnofficialModal(true);
            else if (id === 'TIKTOK') setShowTikTokModal(true);
            else if (id === 'INSTAGRAM') setShowInstagramModal(true);
          }}
        />
      )}
      {showWhatsAppModal && <WhatsAppConnectModal onClose={() => setShowWhatsAppModal(false)} />}
      {showInstagramModal && <InstagramConnectModal onClose={() => setShowInstagramModal(false)} />}
      {commentDmChannel && <CommentReplyModal channel={commentDmChannel} onClose={() => setCommentDmChannel(null)} />}
      {migrateChannel && (
        <MigrateChannelModal
          source={migrateChannel}
          targets={channelList.filter(c => c.type === 'WHATSAPP' && c.id !== migrateChannel.id)}
          onClose={() => setMigrateChannel(null)}
        />
      )}
      {showWhatsAppUnofficialModal && <WhatsAppUnofficialConnectModal onClose={() => setShowWhatsAppUnofficialModal(false)} />}
      <ConfirmDialog
        open={!!deleteChannel}
        title={deleteChannel?.type && deleteChannel.type !== 'WHATSAPP_UNOFFICIAL'
          ? `Hapus kanal "${deleteChannel?.name ?? ''}"?`
          : `Hapus perangkat "${deleteChannel?.name ?? ''}"?`}
        description="Data berikut akan dihapus permanen dan tidak bisa dikembalikan:"
        items={deleteChannel?.type && deleteChannel.type !== 'WHATSAPP_UNOFFICIAL'
          ? [
              'Semua chat & pesan dari kanal ini',
              'Kontak yang hanya chat lewat kanal ini, beserta deal di Pipeline',
              ...(deleteChannel.zernio ? ['Koneksi akun ini di Zernio (diputus otomatis, tidak dihitung tagihan lagi)'] : []),
            ]
          : [
              'Semua chat & pesan dari perangkat ini',
              'Kontak yang hanya chat lewat perangkat ini, beserta deal di Pipeline',
              'Sesi login WhatsApp di perangkat ini',
            ]}
        note={deleteChannel?.zernio
          ? 'Kontak yang juga chat lewat kanal lain tetap disimpan. Untuk nomor WhatsApp Business App (tetap di HP), putuskan juga dari HP: WhatsApp Business → Setelan → Akun → Business Platform → Disconnect.'
          : 'Kontak yang juga pernah chat lewat kanal lain tetap disimpan.'}
        confirmText={deleteChannel?.name}
        confirmLabel="Hapus permanen"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteChannel && deleteMutation.mutate(deleteChannel.id)}
        onClose={() => setDeleteChannel(null)}
      />
      {reconnectChannel && (
        <WhatsAppUnofficialConnectModal
          reconnect={reconnectChannel}
          onClose={() => { setReconnectChannel(null); waUnofficialChannels(); }}
        />
      )}
      {showTikTokModal && <TikTokConnectModal onClose={() => setShowTikTokModal(false)} />}
      {settingsChannel && <ChannelSettingsModal channel={settingsChannel} onClose={() => setSettingsChannel(null)} />}
    </div>
  );
}
