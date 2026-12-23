import api from '../../services/api';

export type StageKind = 'OPEN' | 'WON' | 'LOST';
export type AutoMode = 'AUTO' | 'SUGGEST' | 'MANUAL';

export interface Stage {
  id: string; pipelineId: string; name: string; color: string; position: number; kind: StageKind;
  autoRule: string | null; aiHint: string | null;
}
export interface PaymentProofConfig {
  enabled: boolean;
  amounts: { label: string; amount: number }[];
  tolerance: number;
  maxAgeDays: number;
  receivers: string[];
  visionModel: string | null;
}
export type FieldType = 'TEXT' | 'NUMBER' | 'DATE' | 'SELECT' | 'CHECKBOX';
export type CustomValue = string | number | boolean;
export interface CustomField { id: string; name: string; type: FieldType; options: string[] }
export const FIELD_TYPE_LABEL: Record<FieldType, string> = { TEXT: 'Teks', NUMBER: 'Angka', DATE: 'Tanggal', SELECT: 'Pilihan', CHECKBOX: 'Centang' };
export interface Pipeline {
  id: string; name: string; isDefault: boolean; autoMode: AutoMode; autoCreateDeals: boolean; lostAfterDays: number;
  paymentProofConfig?: PaymentProofConfig | null;
  customFields?: CustomField[] | null;
  stages: Stage[]; _count?: { deals: number };
}
export interface AiSuggestion { stageId: string; confidence: number; reason: string; evidence?: string; at: string }
export interface Reminder { id: string; dueAt: string; note: string | null }
export interface DueReminder extends Reminder {
  dealId: string;
  deal: { title: string; contact: { name: string; phone?: string | null }; owner: { id: string; name: string } | null };
}
export interface Deal {
  id: string; pipelineId: string; stageId: string; contactId: string; ownerId: string | null; title: string; value: number;
  status: 'OPEN' | 'WON' | 'LOST'; lostReason: string | null; expectedCloseAt: string | null; stageEnteredAt: string;
  lastActivityAt: string; wonAt: string | null; lostAt: string | null; aiSuggestion: AiSuggestion | null; createdAt: string;
  customValues?: Record<string, CustomValue> | null;
  /** Pengingat yang belum selesai, terdekat lebih dulu (papan hanya memuat satu). */
  reminders?: Reminder[];
  contact: { id: string; name: string; phone?: string | null; email?: string | null; sourceChannel?: string | null };
  owner: { id: string; name: string; avatar?: string | null } | null;
}
export interface DealPatch {
  title?: string; value?: number; ownerId?: string | null; expectedCloseAt?: string | null;
  customValues?: Record<string, CustomValue | null>;
}
export interface DealActivity {
  id: string; type: 'CREATED' | 'STAGE' | 'UPDATE' | 'NOTE' | 'SUGGESTION'; actor: 'SYSTEM' | 'AI' | 'USER';
  userName: string | null; fromStageId: string | null; toStageId: string | null; message: string | null;
  metadata: { confidence?: number; evidence?: string } | null; createdAt: string;
}
export interface DealDetail extends Deal {
  stage: Stage; pipeline: Pipeline; activities: DealActivity[]; conversationId: string | null;
}

export interface ClosingRow { id: string; title: string; reason: string | null; contact: { name: string; phone: string | null } }
export interface ClosingReview { pending: ClosingRow[]; missed: ClosingRow[]; wonStageId?: string }

const d = <T,>(p: Promise<{ data: { data: T } }>) => p.then(r => r.data.data);

export const crmApi = {
  pipelines: () => d<Pipeline[]>(api.get('/crm/pipelines')),
  createPipeline: (name: string) => d<Pipeline>(api.post('/crm/pipelines', { name })),
  updatePipeline: (id: string, body: Partial<Pick<Pipeline, 'name' | 'autoMode' | 'autoCreateDeals' | 'lostAfterDays' | 'isDefault' | 'paymentProofConfig'>> & { customFields?: (Omit<CustomField, 'id'> & { id?: string })[] }) =>
    d<Pipeline>(api.put(`/crm/pipelines/${id}`, body)),
  saveStages: (id: string, stages: Partial<Stage>[]) => d<Pipeline>(api.put(`/crm/pipelines/${id}/stages`, { stages })),
  deletePipeline: (id: string) => api.delete(`/crm/pipelines/${id}`),
  board: (id: string, q: { search?: string; ownerId?: string }) =>
    d<Deal[]>(api.get(`/crm/pipelines/${id}/board`, { params: Object.fromEntries(Object.entries(q).filter(([, v]) => v)) })),
  createDeal: (body: { contactId: string; pipelineId?: string; stageId?: string; title?: string; value?: number; ownerId?: string | null }) =>
    d<Deal>(api.post('/crm/deals', body)),
  dealForContact: (contactId: string) =>
    d<(Deal & { stage: { name: string; color: string } }) | null>(api.get(`/crm/contacts/${contactId}/deal`)),
  deal: (id: string) => d<DealDetail>(api.get(`/crm/deals/${id}`)),
  updateDeal: (id: string, body: DealPatch) =>
    d<Deal>(api.patch(`/crm/deals/${id}`, body)),
  move: (id: string, stageId: string, lostReason?: string) => d<Deal>(api.post(`/crm/deals/${id}/move`, { stageId, lostReason })),
  /** Aksi massal; dikirim bertahap karena server membatasi 200 deal per permintaan. */
  bulk: async (pipelineId: string, ids: string[], body: { stageId?: string; lostReason?: string; ownerId?: string | null }) => {
    let updated = 0;
    for (let i = 0; i < ids.length; i += 200) {
      updated += (await d<{ updated: number }>(api.post(`/crm/pipelines/${pipelineId}/bulk`, { ids: ids.slice(i, i + 200), ...body }))).updated;
    }
    return updated;
  },
  suggestion: (id: string, accept: boolean) => d<{ accepted: boolean }>(api.post(`/crm/deals/${id}/suggestion`, { accept })),
  closingReview: (pipelineId: string) => d<ClosingReview>(api.get(`/crm/pipelines/${pipelineId}/closing-review`)),
  dismissClosing: (id: string) => api.post(`/crm/deals/${id}/dismiss-closing`),
  dueReminders: (pipelineId: string, until: string) => d<DueReminder[]>(api.get(`/crm/pipelines/${pipelineId}/reminders`, { params: { until } })),
  addReminder: (dealId: string, body: { dueAt: string; note: string }) => d<Reminder>(api.post(`/crm/deals/${dealId}/reminders`, body)),
  updateReminder: (id: string, body: { done?: boolean; dueAt?: string; note?: string }) => api.patch(`/crm/reminders/${id}`, body),
  deleteReminder: (id: string) => api.delete(`/crm/reminders/${id}`),
  note: (id: string, text: string) => d<DealActivity>(api.post(`/crm/deals/${id}/notes`, { text })),
  analyze: (id: string) => d<DealDetail>(api.post(`/crm/deals/${id}/analyze`)),
  deleteDeal: (id: string) => api.delete(`/crm/deals/${id}`),
};

export const rupiah = (n: number) => `Rp ${n.toLocaleString('id-ID')}`;
export const shortRupiah = (n: number) =>
  n >= 1e9 ? `Rp ${(n / 1e9).toFixed(1).replace('.0', '')} M` : n >= 1e6 ? `Rp ${(n / 1e6).toFixed(1).replace('.0', '')} jt` : rupiah(n);

export function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'baru saja';
  if (s < 3600) return `${Math.floor(s / 60)} mnt`;
  if (s < 86400) return `${Math.floor(s / 3600)} j`;
  return `${Math.floor(s / 86400)} hr`;
}

/** Tanggal "YYYY-MM-DD" → "23 Des 2026" tanpa pergeseran zona waktu. */
export const dateLabel = (ymd: string) =>
  new Date(`${ymd.slice(0, 10)}T12:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

const midnight = (iso: string | number) => new Date(iso).setHours(0, 0, 0, 0);
/** "Hari ini 09.00", "Besok 09.00", atau "24 Des 09.00". */
export function dueLabel(iso: string) {
  const days = Math.round((midnight(iso) - midnight(Date.now())) / 86_400_000);
  const time = new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const day = days === 0 ? 'Hari ini' : days === 1 ? 'Besok' : days === -1 ? 'Kemarin'
    : new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
  return `${day} ${time}`;
}
export const isOverdue = (iso: string) => new Date(iso).getTime() < Date.now();

export const LOST_REASONS = ['Terlalu mahal', 'Tidak merespons', 'Pilih kompetitor', 'Belum butuh sekarang', 'Tidak sesuai kebutuhan', 'Lainnya'];
export const AUTO_RULE_LABEL: Record<string, string> = {
  FIRST_CHAT: 'Chat pertama masuk',
  REPLIED: 'Pelanggan sudah dibalas',
  INTEREST: 'AI: menunjukkan minat beli',
  PAYMENT_SENT: 'Info pembayaran dikirim',
};
export const AUTO_MODE_LABEL: Record<AutoMode, { label: string; hint: string }> = {
  AUTO: { label: 'Otomatis', hint: 'Sistem & AI memindahkan kartu (Closing tetap dikonfirmasi agen)' },
  SUGGEST: { label: 'Saran saja', hint: 'Aturan sistem jalan, AI hanya memberi saran' },
  MANUAL: { label: 'Manual', hint: 'Tidak ada otomasi' },
};
export const errMsg = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Terjadi kesalahan';
