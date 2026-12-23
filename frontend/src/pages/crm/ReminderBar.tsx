import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlarmClock, ChevronDown } from 'lucide-react';
import toast from 'react-hot-toast';
import { crmApi, dueLabel, DueReminder, errMsg, isOverdue } from './api';
import ReminderModal, { useReminderRefresh } from './ReminderModal';

const endOfToday = () => new Date(new Date().setHours(23, 59, 59, 999)).toISOString();

/** Follow-up yang terlambat dan jatuh tempo hari ini. Tidak tampil bila kosong. */
export default function ReminderBar({ pipelineId, showOwner, onOpen }: { pipelineId: string; showOwner: boolean; onOpen: (id: string) => void }) {
  const refresh = useReminderRefresh();
  const [open, setOpen] = useState(true);
  const [editing, setEditing] = useState<DueReminder | null>(null);
  const { data: rows = [] } = useQuery({
    queryKey: ['crm-reminders', pipelineId],
    queryFn: () => crmApi.dueReminders(pipelineId, endOfToday()),
    refetchInterval: 60_000,
  });
  const done = useMutation({
    mutationFn: (r: DueReminder) => crmApi.updateReminder(r.id, { done: true }),
    onSuccess: (_x, r) => { refresh(); toast.success(`Follow-up ${r.deal.title} selesai`); },
    onError: e => toast.error(errMsg(e)),
  });
  if (!rows.length) return null;
  const late = rows.filter(r => isOverdue(r.dueAt)).length;
  const summary = [late && `${late} terlambat`, rows.length - late && `${rows.length - late} hari ini`].filter(Boolean).join(' · ');

  return (
    <section className="flex-shrink-0 border-b border-amber-200 bg-amber-50 px-5 py-2">
      <button onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex w-full items-center gap-2 py-1 text-left text-sm font-medium text-amber-900">
        <AlarmClock className="h-4 w-4" />Follow-up: {summary}
        <ChevronDown className={`ml-auto h-4 w-4 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul className="mt-1 max-h-48 divide-y divide-amber-100 overflow-y-auto rounded-lg border border-amber-200 bg-white">
          {rows.map(r => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
              <button onClick={() => onOpen(r.dealId)} className="min-w-0 flex-1 basis-60 text-left">
                <span className="flex items-center gap-2 text-sm">
                  <span className="truncate font-medium text-gray-900">{r.deal.title}</span>
                  <span className={`flex-shrink-0 text-xs ${isOverdue(r.dueAt) ? 'text-red-600' : 'text-gray-500'}`}>{dueLabel(r.dueAt)}</span>
                </span>
                <span className="block truncate text-xs text-gray-500" title={r.note ?? undefined}>
                  {r.note || r.deal.contact.phone || '-'}{showOwner && ` · ${r.deal.owner?.name ?? 'Belum ada pemilik'}`}
                </span>
              </button>
              <div className="flex gap-2">
                <button onClick={() => setEditing(r)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50">Tunda</button>
                <button disabled={done.isPending} onClick={() => done.mutate(r)} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">Selesai</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <ReminderModal dealId={editing.dealId} title={editing.deal.title} reminder={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
