import { ReactNode, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Copy, Edit2, MessageSquare, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { contactService, leadSourceService } from '../services/index';
import { rupiah } from '../pages/crm/api';
import BrandLogo, { brandName } from './BrandLogo';
import { Avatar, Spinner } from './ui/index';
import type { Contact } from '../types';

const PROFILE = [['name', 'Nama lengkap'], ['age', 'Usia'], ['city', 'Asal kota'], ['education', 'Pendidikan terakhir']] as const;
const CONV_STATUS: Record<string, string> = { OPEN: 'Terbuka', PENDING: 'Tertunda', CLOSED: 'Selesai' };
const DEAL_STATUS: Record<string, [string, string]> = {
  OPEN: ['Berjalan', 'bg-primary/10 text-primary'], WON: ['Closing', 'bg-green-50 text-green-700'], LOST: ['Gagal', 'bg-red-50 text-red-700'],
};
const date = (v?: string | null, time = false) =>
  v ? new Date(v).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', ...(time && { hour: '2-digit', minute: '2-digit' }) }) : '';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-gray-100 px-5 py-4 last:border-0">
      <h4 className="mb-3 text-sm font-semibold text-gray-900">{title}</h4>
      {children}
    </section>
  );
}

function Rows({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="space-y-2 text-sm">
      {items.map(([label, value]) => (
        <div key={label} className="flex gap-3">
          <dt className="w-36 flex-shrink-0 text-gray-500">{label}</dt>
          <dd className="min-w-0 flex-1 break-words text-gray-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Panel detail kontak di sisi kanan halaman Kontak. */
export default function ContactDrawer({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (c: Contact) => void }) {
  const qc = useQueryClient();
  const { data: c, isLoading, isError } = useQuery({ queryKey: ['contact-detail', id], queryFn: () => contactService.detail(id), staleTime: 0, retry: 1 });
  const { data: leadSources = [] } = useQuery({ queryKey: ['lead-sources'], queryFn: leadSourceService.list });

  useEffect(() => {
    // Saat jendela edit terbuka di atas panel, Escape tidak menutup panelnya.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isIg = c?.sourceChannel === 'INSTAGRAM';
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success('Nomor disalin'), () => toast.error('Gagal menyalin'));
  const setLead = (value: string) =>
    leadSourceService.setForContact(id, value || null)
      .then(() => {
        ['contact-detail', 'contacts', 'lead-sources'].forEach(k => qc.invalidateQueries({ queryKey: [k] }));
        toast.success('Sumber lead diperbarui');
      })
      .catch((e: any) => toast.error(e?.response?.data?.message || 'Gagal memperbarui sumber lead'));

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <aside role="dialog" aria-label="Detail kontak" className="relative flex h-full w-full flex-col bg-white shadow-xl sm:w-[440px]">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <h3 className="text-base font-semibold text-gray-900">Detail kontak</h3>
          <button onClick={onClose} aria-label="Tutup detail" className="-mr-2 rounded-md p-2 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
        </div>

        {isLoading ? <Spinner className="mx-auto mt-12 h-6 w-6 text-primary" />
          : isError || !c ? <p className="px-5 py-10 text-center text-sm text-gray-600">Detail kontak gagal dimuat. Tutup lalu coba lagi.</p> : (
            <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin pb-[env(safe-area-inset-bottom)]">
              <div className="border-b border-gray-100 px-5 py-4">
                <div className="flex items-center gap-3">
                  <Avatar name={c.name} src={c.avatar} size="lg" />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-base font-semibold text-gray-900">{c.name}</p>
                    {c.phone && !isIg && (
                      <button onClick={() => copy(c.phone!)} aria-label="Salin nomor" className="mt-0.5 inline-flex items-center gap-1.5 text-sm tabular-nums text-gray-600 hover:text-primary">
                        {c.phone}<Copy className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-4 flex gap-2">
                  {c.conversations[0] && (
                    <Link to={`/inbox/${c.conversations[0].id}`} className="flex h-10 flex-1 items-center justify-center gap-2 rounded-md bg-primary text-sm font-medium text-white hover:opacity-90">
                      <MessageSquare className="h-4 w-4" />Buka chat
                    </Link>
                  )}
                  <button onClick={() => onEdit(c)} className="flex h-10 flex-1 items-center justify-center gap-2 rounded-md border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50">
                    <Edit2 className="h-4 w-4" />Edit
                  </button>
                </div>
              </div>

              <Section title="Data diri">
                <Rows items={PROFILE.map(([k, label]) => [label, c.metadata?.profile?.[k] ?? ''])} />
              </Section>

              <Section title="Info kontak">
                <Rows items={[
                  ['Sumber', c.sourceChannel === 'MANUAL' ? 'Ditambah manual' : c.sourceChannel ? brandName(c.sourceChannel) : ''],
                  ['Sumber lead', (
                    <select key="lead" aria-label="Sumber lead" value={c.leadSourceId ?? ''} onChange={e => setLead(e.target.value)} className="-my-1 w-full rounded-md border border-gray-200 bg-white px-2 py-1 text-sm focus:border-primary focus:outline-none">
                      <option value="">Belum terbaca</option>
                      {leadSources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  )],
                  ['Email', c.email ?? ''],
                  ['Kontak pertama', date(c.firstContactDate)],
                  ['Jumlah pesan', c.totalMessages.toLocaleString('id-ID')],
                  ['Balasan AI', c.metadata?.aiDisabled ? 'Dimatikan untuk kontak ini' : 'Mengikuti pengaturan kanal'],
                ]} />
              </Section>

              <Section title="Percakapan">
                {!c.conversations.length ? <p className="text-sm text-gray-500">Belum ada percakapan.</p> : (
                  <ul className="-mx-2 space-y-1">
                    {c.conversations.map(v => (
                      <li key={v.id}>
                        <Link to={`/inbox/${v.id}`} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-gray-50">
                          <BrandLogo type={v.channel.type} size={32} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline justify-between gap-2">
                              <span className="truncate text-sm font-medium text-gray-900">{v.channel.name}</span>
                              <span className="flex-shrink-0 text-xs text-gray-500">{date(v.lastMessageAt, true)}</span>
                            </span>
                            <span className="block truncate text-xs text-gray-600">{v.lastMessage || 'Belum ada pesan'}</span>
                            <span className="block text-xs text-gray-500">
                              {CONV_STATUS[v.status] ?? v.status}{v.assignments[0] && ` · ${v.assignments[0].user.name}`}
                            </span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              <Section title="Deal">
                {!c.deals.length ? <p className="text-sm text-gray-500">Belum ada deal.</p> : (
                  <ul className="-mx-2 space-y-1">
                    {c.deals.map(d => (
                      <li key={d.id}>
                        <Link to={`/pipeline?deal=${d.id}`} className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-gray-50">
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="truncate text-sm font-medium text-gray-900">{d.title}</span>
                              <span className={`flex-shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${DEAL_STATUS[d.status]?.[1] ?? ''}`}>{DEAL_STATUS[d.status]?.[0] ?? d.status}</span>
                            </span>
                            <span className="block truncate text-xs text-gray-500">
                              {[d.pipeline.name, d.stage.name, d.value ? rupiah(d.value) : '', d.owner?.name].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                          <ChevronRight className="h-4 w-4 flex-shrink-0 text-gray-400" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>
          )}
      </aside>
    </div>
  );
}
