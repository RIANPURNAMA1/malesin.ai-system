import { CrmTabs } from './PipelinePage';
import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { contactService, leadSourceService, ContactProfile } from '../services/index';
import { Avatar, Badge, Spinner, Input } from '../components/ui/index';
import { Button } from '../components/ui/Button';
import { format } from 'date-fns';
import { Search, Edit2, X, RefreshCw, ArrowLeft, ArrowRight, SlidersHorizontal, Download, ClipboardList } from 'lucide-react';
import { useSocketStore } from '../store/socket.store';
import { useAuthStore } from '../store/auth.store';
import ContactDrawer from '../components/ContactDrawer';
import ContactExportModal from '../components/ContactExportModal';
import toast from 'react-hot-toast';
import type { Contact } from '../types';

const SOURCE_OPTIONS = [
  { value: '', label: 'All Sources' },
  { value: 'WHATSAPP', label: 'WhatsApp Business' },
  { value: 'WHATSAPP_UNOFFICIAL', label: 'WhatsApp Unofficial' },
  { value: 'INSTAGRAM', label: 'Instagram' },
  { value: 'FACEBOOK', label: 'Facebook' },
  { value: 'TIKTOK', label: 'TikTok' },
];

const SOURCE_COLORS: Record<string, string> = {
  WHATSAPP: '#22c55e',
  WHATSAPP_UNOFFICIAL: '#25D366',
  INSTAGRAM: '#e44d8c',
  FACEBOOK: '#1877f2',
  TIKTOK: '#000000',
};

const COLUMNS = [
  { label: 'Kontak', cls: 'text-left' },
  { label: 'Nama Lengkap', cls: 'text-left' },
  { label: 'Usia', cls: 'text-left' },
  { label: 'Asal Kota', cls: 'text-left' },
  { label: 'Pendidikan', cls: 'text-left' },
  { label: 'Sumber', cls: 'text-left' },
  { label: 'Sumber Lead', cls: 'text-left' },
  { label: 'Kontak Pertama', cls: 'text-left' },
  { label: 'Pesan', cls: 'text-center' },
  { label: 'Aksi', cls: 'text-right' },
];

/** Isian data diri dari formulir di chat (contact.metadata.profile). */
const PROFILE_INPUTS = [['name', 'Nama lengkap'], ['age', 'Usia'], ['city', 'Asal kota'], ['education', 'Pendidikan terakhir']] as const;

const controlCls =
  'h-10 rounded-md border border-gray-200 bg-white text-sm text-gray-700 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';

export default function ContactsPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sourceFilter, setSourceFilter] = useState('');
  const [leadFilter, setLeadFilter] = useState('');
  const { data: leadSources = [] } = useQuery({ queryKey: ['lead-sources'], queryFn: leadSourceService.list });
  const isAdmin = ['OWNER', 'ADMIN'].includes(useAuthStore(s => s.user?.role) ?? '');
  // ?contact=<id>: panel detail bisa dibuka ulang atau dibagikan lewat link.
  const [params, setParams] = useSearchParams();
  const detailId = params.get('contact');
  const openDetail = (id: string) => setParams({ contact: id });
  const closeDetail = useCallback(() => setParams({}, { replace: true }), [setParams]);
  const [exporting, setExporting] = useState(false);
  const [editContact, setEditContact] = useState<Contact | null>(null);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'done' | 'error'>('idle');
  const [syncTotal, setSyncTotal] = useState(0);
  const socket = useSocketStore((s) => s.socket);
  const qc = useQueryClient();

  useEffect(() => {
    if (!socket) return;
    const onStart = () => { setSyncStatus('syncing'); setSyncTotal(0); };
    const onComplete = ({ total }: { total: number }) => { setSyncStatus('done'); setSyncTotal(total); qc.invalidateQueries({ queryKey: ['contacts'] }); };
    const onError = () => { setSyncStatus('error'); };
    socket.on('wa-unofficial:sync-start', onStart);
    socket.on('wa-unofficial:sync-complete', onComplete);
    socket.on('wa-unofficial:sync-error', onError);
    return () => {
      socket.off('wa-unofficial:sync-start', onStart);
      socket.off('wa-unofficial:sync-complete', onComplete);
      socket.off('wa-unofficial:sync-error', onError);
    };
  }, [socket, qc]);

  const { data, isLoading } = useQuery({
    queryKey: ['contacts', search, page, sourceFilter, leadFilter],
    queryFn: () => contactService.list({ search, page, limit: 20, sourceChannel: sourceFilter || undefined, leadSourceId: leadFilter || undefined }),
    placeholderData: (prev) => prev,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Partial<Contact> & { profile?: ContactProfile } }) => contactService.update(id, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contacts'] });
      qc.invalidateQueries({ queryKey: ['contact-detail'] });
      toast.success('Contact updated');
      setEditContact(null);
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Failed to update contact'),
  });

  const rescan = useMutation({
    mutationFn: contactService.rescanProfiles,
    onSuccess: res => { qc.invalidateQueries({ queryKey: ['contacts'] }); toast.success(res.message || 'Selesai'); },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Gagal membaca chat lama'),
  });
  const setProfile = (key: keyof ContactProfile, value: string) =>
    setEditContact(c => c && { ...c, metadata: { ...c.metadata, profile: { ...c.metadata?.profile, [key]: value } } });

  const total = data?.pagination.total || 0;
  const totalPages = data?.pagination.totalPages || 0;
  const rows = data?.data ?? [];

  return (
    <div className="h-full overflow-y-auto scrollbar-thin bg-gray-50">
      {/* Header */}
      <div className="border-b border-gray-200 bg-white px-4 py-5 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <CrmTabs />
          <h1 className="text-xl font-semibold text-gray-900">Contacts</h1>
          {syncStatus === 'syncing' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
              <RefreshCw className="h-3 w-3 animate-spin" /> Syncing...
            </span>
          )}
          {syncStatus === 'done' && (
            <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-700">
              {syncTotal} contacts synced
            </span>
          )}
          {syncStatus === 'error' && (
            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-600">
              Sync failed
            </span>
          )}
        </div>
      </div>

      <div className="bg-white px-4 pb-5 sm:px-6">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2 py-4">
          <div className="relative">
            <SlidersHorizontal className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            <select
              aria-label="Filter source"
              value={sourceFilter}
              onChange={e => { setSourceFilter(e.target.value); setPage(1); }}
              className={`${controlCls} pl-9 pr-8`}
            >
              {SOURCE_OPTIONS.map(o => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
          <select
            aria-label="Filter sumber lead"
            value={leadFilter}
            onChange={e => { setLeadFilter(e.target.value); setPage(1); }}
            className={`${controlCls} px-3`}
          >
            <option value="">Semua sumber lead</option>
            {leadSources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            <option value="none">Tanpa sumber lead</option>
          </select>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              placeholder="Search contacts..."
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(1); }}
              className={`${controlCls} w-full pl-9 pr-3 placeholder-gray-400`}
            />
          </div>
          {isAdmin && (
            <div className="flex gap-2 sm:ml-auto">
              <button onClick={() => rescan.mutate()} disabled={rescan.isPending} title="Isi nama, usia, kota, dan pendidikan dari formulir di chat lama" className={`${controlCls} flex items-center gap-2 whitespace-nowrap px-3 font-medium hover:bg-gray-50 disabled:opacity-60`}>
                {rescan.isPending ? <RefreshCw className="h-4 w-4 animate-spin text-gray-500" /> : <ClipboardList className="h-4 w-4 text-gray-500" />}Ambil data chat lama
              </button>
              <button onClick={() => setExporting(true)} className={`${controlCls} flex items-center gap-2 px-3 font-medium hover:bg-gray-50`}>
                <Download className="h-4 w-4 text-gray-500" />Download
              </button>
            </div>
          )}
        </div>

        {/* Tabel */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1080px] text-sm">
            <thead>
              <tr className="text-gray-900">
                {COLUMNS.map(c => (
                  <th key={c.label} className={`whitespace-nowrap px-3 py-2.5 font-semibold ${c.cls}`}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={COLUMNS.length} className="py-12"><Spinner className="mx-auto h-6 w-6 text-primary" /></td></tr>
              ) : !rows.length ? (
                <tr>
                  <td colSpan={COLUMNS.length} className="px-3 py-4 text-gray-700">
                    <p>No contacts found</p>
                    <p className="mt-1 text-xs text-gray-500">Connect a channel to start receiving contacts</p>
                  </td>
                </tr>
              ) : rows.map(contact => (
                <tr key={contact.id} onClick={() => openDetail(contact.id)} className="cursor-pointer border-t border-gray-100 transition-colors hover:bg-gray-50">
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={contact.name} size="sm" />
                      <div className="min-w-0 max-w-[200px]">
                        <button onClick={e => { e.stopPropagation(); openDetail(contact.id); }} title={contact.name} className="block max-w-full truncate text-left font-medium leading-tight text-gray-900 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">{contact.name}</button>
                        {/* Untuk Instagram, kolom phone berisi ID akun, bukan nomor telepon. */}
                        {contact.phone && contact.sourceChannel !== 'INSTAGRAM' && <span className="block text-xs tabular-nums text-gray-500">{contact.phone}</span>}
                        {contact.email && <span className="block truncate text-xs text-gray-500">{contact.email}</span>}
                      </div>
                    </div>
                  </td>
                  {PROFILE_INPUTS.map(([key]) => (
                    <td key={key} className="px-3 py-3 text-gray-700">
                      <span className="block max-w-[180px] truncate" title={contact.metadata?.profile?.[key]}>{contact.metadata?.profile?.[key]}</span>
                    </td>
                  ))}
                  <td className="px-3 py-3">
                    {contact.sourceChannel ? (
                      <Badge label={contact.sourceChannel.replace('_', ' ')} color={SOURCE_COLORS[contact.sourceChannel] || '#0E3F96'} />
                    ) : <span className="text-gray-400">—</span>}
                  </td>
                  <td className="px-3 py-3">
                    {contact.leadSource ? (
                      <Badge label={contact.leadSource.name} color={contact.leadSource.color} />
                    ) : <span className="text-gray-400">—</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-gray-700">{format(new Date(contact.firstContactDate), 'dd MMM yyyy')}</td>
                  <td className="px-3 py-3 text-center tabular-nums text-gray-700">{contact.totalMessages}</td>
                  <td className="px-3 py-3 text-right">
                    <button
                      onClick={e => { e.stopPropagation(); setEditContact(contact); }}
                      aria-label={`Edit ${contact.name}`}
                      className="rounded-md p-2 text-gray-500 transition-colors hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Footer paginasi */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-gray-700">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page <= 1}
              aria-label="Previous page"
              className="flex h-9 w-9 items-center justify-center rounded-md border border-gray-200 bg-white transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <span>Page</span>
            <span className="flex h-9 min-w-[48px] items-center justify-center rounded-md border border-gray-200 bg-white px-3 tabular-nums">{page}</span>
            <span>of {totalPages}</span>
            <button
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              aria-label="Next page"
              className="flex h-9 w-9 items-center justify-center rounded-md border border-gray-200 bg-white transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          <div className="flex items-center gap-3">
            <span>Per page: 20</span>
            <span>Total: {total.toLocaleString('id-ID')}</span>
          </div>
        </div>
      </div>

      {detailId && <ContactDrawer key={detailId} id={detailId} onClose={closeDetail} onEdit={setEditContact} />}

      {exporting && (
        <ContactExportModal
          filter={{ search: search || undefined, sourceChannel: sourceFilter || undefined, leadSourceId: leadFilter || undefined }}
          filterLabel={[
            sourceFilter && SOURCE_OPTIONS.find(o => o.value === sourceFilter)?.label,
            leadFilter && (leadFilter === 'none' ? 'Tanpa sumber lead' : leadSources.find(s => s.id === leadFilter)?.name),
            search && `pencarian "${search}"`,
          ].filter(Boolean).join(', ')}
          onClose={() => setExporting(false)}
        />
      )}

      {/* Modal edit */}
      {editContact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setEditContact(null)}>
          <div className="absolute inset-0 bg-black/40" />
          <div
            role="dialog"
            aria-modal="true"
            className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-lg bg-white shadow-xl animate-slide-up"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
              <h3 className="text-base font-semibold text-gray-900">Edit Contact</h3>
              <button onClick={() => setEditContact(null)} aria-label="Close" className="rounded-md p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={e => {
                e.preventDefault();
                updateMutation.mutate({ id: editContact.id, payload: { name: editContact.name, phone: editContact.phone, email: editContact.email, profile: Object.fromEntries(PROFILE_INPUTS.map(([k]) => [k, editContact.metadata?.profile?.[k] ?? ''])) } });
              }}
              className="space-y-4 px-5 py-5"
            >
              <Input
                label="Name"
                value={editContact.name}
                onChange={e => setEditContact({ ...editContact, name: e.target.value })}
                required
              />
              <Input
                label="Phone"
                value={editContact.phone || ''}
                onChange={e => setEditContact({ ...editContact, phone: e.target.value })}
              />
              <Input
                label="Email"
                type="email"
                value={editContact.email || ''}
                onChange={e => setEditContact({ ...editContact, email: e.target.value })}
              />
              <div className="border-t border-gray-200 pt-4">
                <p className="mb-3 text-sm font-medium text-gray-900">Data diri</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {PROFILE_INPUTS.map(([key, label]) => (
                    <Input key={key} label={label} maxLength={80} value={editContact.metadata?.profile?.[key] ?? ''} onChange={e => setProfile(key, e.target.value)} />
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-gray-200 pt-4">
                <button
                  type="button"
                  onClick={() => setEditContact(null)}
                  className="h-10 rounded-md border border-gray-200 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <Button type="submit" loading={updateMutation.isPending}>
                  Save Changes
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}