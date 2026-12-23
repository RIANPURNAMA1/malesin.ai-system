import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { crmApi, dueLabel, errMsg, Reminder } from './api';

const INPUT = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-primary/50 focus:outline-none';
const pad = (n: number) => String(n).padStart(2, '0');
const toLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(9, 0, 0, 0); return d; };
const PRESETS: [string, () => Date][] = [
  ['1 jam lagi', () => new Date(Date.now() + 3_600_000)],
  ['Besok 09.00', () => inDays(1)],
  ['3 hari lagi', () => inDays(3)],
  ['Minggu depan', () => inDays(7)],
];

/** Segarkan semua tampilan yang memuat pengingat deal. */
export function useReminderRefresh() {
  const qc = useQueryClient();
  return () => ['crm-reminders', 'crm-board', 'deal'].forEach(k => qc.invalidateQueries({ queryKey: [k] }));
}

/** Buat pengingat baru, atau jadwalkan ulang bila `reminder` diisi. */
export default function ReminderModal({ dealId, title, reminder, onClose }: {
  dealId: string; title: string; reminder?: Reminder; onClose: () => void;
}) {
  const refresh = useReminderRefresh();
  const [due, setDue] = useState(() => toLocal(inDays(1)));
  const [note, setNote] = useState(reminder?.note ?? '');
  const save = useMutation({
    mutationFn: async () => {
      const body = { dueAt: new Date(due).toISOString(), note: note.trim() };
      if (reminder) await crmApi.updateReminder(reminder.id, body);
      else await crmApi.addReminder(dealId, body);
      return body.dueAt;
    },
    onSuccess: dueAt => { refresh(); toast.success(`Diingatkan ${dueLabel(dueAt)}`); onClose(); },
    onError: e => toast.error(errMsg(e)),
  });
  const past = !due || new Date(due).getTime() < Date.now() - 60_000;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <form role="dialog" aria-modal="true" aria-label="Pengingat follow-up" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl"
        onClick={e => e.stopPropagation()} onKeyDown={e => e.key === 'Escape' && onClose()}
        onSubmit={e => { e.preventDefault(); if (!past && !save.isPending) save.mutate(); }}>
        <h3 className="text-sm font-semibold text-gray-900">{reminder ? 'Jadwalkan ulang' : 'Ingatkan follow-up'}</h3>
        <p className="mb-3 truncate text-xs text-gray-500">{title}</p>
        <div className="mb-3 flex flex-wrap gap-1.5">
          {PRESETS.map(([label, at]) => {
            const v = toLocal(at());
            return (
              <button key={label} type="button" onClick={() => setDue(v)} aria-pressed={v === due}
                className={`rounded-full border px-2.5 py-1 text-xs transition ${v === due ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}>{label}</button>
            );
          })}
        </div>
        <label className="block text-xs font-medium text-gray-600">Waktu
          <input type="datetime-local" required value={due} onChange={e => setDue(e.target.value)} className={INPUT} />
        </label>
        {past && <p className="mt-1 text-xs text-red-600">Pilih waktu yang belum lewat.</p>}
        <label className="mt-3 block text-xs font-medium text-gray-600">Catatan (opsional)
          <input autoFocus maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder="Mis. tanyakan jadi daftar atau tidak" className={INPUT} />
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">Batal</button>
          <button type="submit" disabled={past || save.isPending} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">Simpan</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
