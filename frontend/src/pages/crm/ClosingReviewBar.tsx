import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Trophy } from 'lucide-react';
import toast from 'react-hot-toast';
import { crmApi, ClosingRow, errMsg } from './api';

/** Daftar deal yang menunggu kepastian closing dari admin/agen. Tidak tampil bila kosong. */
export default function ClosingReviewBar({ pipelineId, onOpen }: { pipelineId: string; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(true);
  const { data } = useQuery({ queryKey: ['crm-closing', pipelineId], queryFn: () => crmApi.closingReview(pipelineId) });

  const answer = useMutation({
    mutationFn: async ({ row, missed, won }: { row: ClosingRow; missed: boolean; won: boolean }) => {
      if (!missed) await crmApi.suggestion(row.id, won);
      else if (won) await crmApi.move(row.id, data!.wonStageId!);
      else await crmApi.dismissClosing(row.id);
    },
    onSuccess: (_r, { row, won }) => {
      ['crm-closing', 'crm-board'].forEach(k => qc.invalidateQueries({ queryKey: [k] }));
      qc.invalidateQueries({ queryKey: ['deal', row.id] });
      if (won) toast.success(`${row.title} dicatat closing`);
    },
    onError: e => toast.error(errMsg(e)),
  });

  const rows = [
    ...(data?.pending ?? []).map(row => ({ row, missed: false })),
    ...(data?.missed ?? []).map(row => ({ row, missed: true })),
  ];
  if (!rows.length) return null;

  return (
    <section className="flex-shrink-0 border-b border-emerald-200 bg-emerald-50 px-5 py-2">
      <button onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex w-full items-center gap-2 py-1 text-left text-sm font-medium text-emerald-800">
        <Trophy className="h-4 w-4" />Perlu konfirmasi closing ({rows.length})
        <ChevronDown className={`ml-auto h-4 w-4 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul className="mt-1 max-h-48 divide-y divide-emerald-100 overflow-y-auto rounded-lg border border-emerald-200 bg-white">
          {rows.map(({ row, missed }) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
              <button onClick={() => onOpen(row.id)} className="min-w-0 flex-1 basis-60 text-left">
                <span className="block truncate text-sm font-medium text-gray-900">
                  {row.title}
                  {missed && <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-normal text-red-600">Terlanjur Batal otomatis</span>}
                </span>
                <span className="block truncate text-xs text-gray-500" title={row.reason ?? undefined}>{row.reason || row.contact.phone || '-'}</span>
              </button>
              <div className="flex gap-2">
                <button disabled={answer.isPending} onClick={() => answer.mutate({ row, missed, won: false })}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50">Bukan closing</button>
                <button disabled={answer.isPending} onClick={() => answer.mutate({ row, missed, won: true })}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50">Konfirmasi closing</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
