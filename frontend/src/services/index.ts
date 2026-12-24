import api from './api';
import { Post, Message, Channel, Contact, Label, AnalyticsOverview, PaginatedResponse, ApiResponse, AiAgent, AiProvider, AiProviderInfo, AiKnowledge, AiKnowledgeMedia, AiMedia, AiMediaTrigger, AiTestResponseResult, AiFollowUpConfig, AiRoutingConfig, LeadSource, AiEvaluation, AiAgentVersion, AiReplyItem, AiReplyFilter, AiReviewPayload, AiReviewVerdict, AiReplyContextMessage, AiLearningSuggestion, AiLearningStatus, AiOrchestrationConfig, AiStyleConfig, AiScheduleConfig, AiTokenSaverConfig, AiTokenSaverStats, MusicTrack, CatalogTrack } from '../types';

export const messageService = {
  list: (conversationId: string, page = 1, limit = 50) =>
    api.get<PaginatedResponse<Message>>(`/conversations/${conversationId}/messages`, { params: { page, limit } }).then(r => r.data),

  send: (conversationId: string, payload: { type: string; content?: string; mediaUrl?: string; fileName?: string }) =>
    api.post<ApiResponse<Message>>(`/conversations/${conversationId}/messages`, payload).then(r => r.data.data),
};

export interface CommentTestResult {
  result: 'none' | 'reply' | 'skipped' | 'needs_admin';
  by?: 'rule' | 'ai';
  ruleName?: string | null;
  reason?: string | null;
  dm?: string;
  publicReply?: string;
}
export interface CommentLogItem {
  id: string; at: string; username: string; text: string; permalink: string;
  status: 'sent' | 'skipped' | 'needs_admin' | 'failed';
  by: 'rule' | 'ai'; ruleName: string; reply: string; reason: string; via: string;
}

export const channelService = {
  list: () => api.get<ApiResponse<Channel[]>>('/channels').then(r => r.data.data),
  get: (id: string) => api.get<ApiResponse<Channel>>(`/channels/${id}`).then(r => r.data.data),
  create: (payload: Partial<Channel> & { accessToken?: string }) =>
    api.post<ApiResponse<Channel>>('/channels', payload).then(r => r.data.data),
  update: (id: string, payload: Partial<Channel> & { accessToken?: string }) =>
    api.put<ApiResponse<Channel>>(`/channels/${id}`, payload).then(r => r.data.data),
  delete: (id: string) => api.delete(`/channels/${id}`),
  /** WhatsApp resmi lewat Zernio: dapatkan link Embedded Signup. */
  /** mode 'api' = nomor khusus API; 'business_app' = tetap dipakai di aplikasi WhatsApp Business (coexistence). */
  zernioConnect: (mode: 'api' | 'business_app' = 'api', platform: 'whatsapp' | 'instagram' = 'whatsapp') =>
    api.post<ApiResponse<{ authUrl: string }>>('/channels/zernio/connect', { mode, platform }).then(r => r.data.data),
  /** Pindahkan chat/kontak/riwayat dari kanal WhatsApp lama ke WhatsApp Business. dryRun = hanya hitung. */
  migrateData: (sourceId: string, payload: { targetChannelId: string; copySettings?: boolean; deleteSource?: boolean; dryRun?: boolean }) =>
    api.post<ApiResponse<{ conversations: number; messages: number; contacts: number; broadcasts: number; merged: number; moved: number; dryRun: boolean; sourceDeleted: boolean }>>(`/channels/${sourceId}/migrate-data`, payload).then(r => r.data.data),
  /** Balasan Komentar Instagram: coba pengaturan tanpa mengirim ke Instagram. */
  testCommentReply: (id: string, payload: { config: unknown; text: string; postUrl?: string }) =>
    api.post<ApiResponse<CommentTestResult>>(`/channels/${id}/comment-reply/test`, payload, { timeout: 90_000 }).then(r => r.data.data),
  commentHistory: (id: string) => api.get<ApiResponse<CommentLogItem[]>>(`/channels/${id}/comment-reply/history`).then(r => r.data.data),
  zernioComplete: (payload: { accountId: string; username?: string; platform?: 'whatsapp' | 'instagram' }) =>
    api.post<ApiResponse<Channel>>('/channels/zernio/complete', payload).then(r => r.data.data),
};

export interface ContactFilter { search?: string; sourceChannel?: string; leadSourceId?: string }
export type ContactProfile = Partial<Record<'name' | 'age' | 'city' | 'education', string>>;
export interface ContactDetail extends Contact {
  conversations: {
    id: string; status: string; lastMessage: string | null; lastMessageAt: string | null;
    channel: { id: string; name: string; type: string };
    assignments: { user: { id: string; name: string } }[];
  }[];
  deals: { id: string; title: string; value: number; status: string; stage: { name: string }; pipeline: { name: string }; owner: { name: string } | null }[];
}
export interface ContactGroup { key: string; name: string; count: number }

export const contactService = {
  list: (params: { search?: string; page?: number; limit?: number; sourceChannel?: string; leadSourceId?: string } = {}) =>
    api.get<PaginatedResponse<Contact>>('/contacts', { params }).then(r => r.data),
  get: (id: string) => api.get<ApiResponse<Contact>>(`/contacts/${id}`).then(r => r.data.data),
  detail: (id: string) => api.get<ApiResponse<ContactDetail>>(`/contacts/${id}/detail`).then(r => r.data.data),
  update: (id: string, payload: Partial<Contact> & { profile?: ContactProfile }) =>
    api.put<ApiResponse<Contact>>(`/contacts/${id}`, payload).then(r => r.data.data),
  /** Isi data diri dari formulir di chat lama. */
  rescanProfiles: () => api.post<ApiResponse<{ scanned: number; updated: number }>>('/contacts/profile/rescan', {}, { timeout: 120_000 }).then(r => r.data),
  exportSummary: (filter: ContactFilter) =>
    api.get<ApiResponse<Record<'channel' | 'lead', ContactGroup[]>>>('/contacts/export/summary', { params: filter }).then(r => r.data.data),
  exportXlsx: (params: ContactFilter & { groupBy: 'channel' | 'lead'; keys: string }) =>
    api.get<Blob>('/contacts/export', { params, responseType: 'blob' }).then(r => r.data),
  // Nomor tanpa AI (contact.metadata.aiDisabled)
  listAiExcluded: () => api.get<ApiResponse<Contact[]>>('/contacts/ai-excluded').then(r => r.data.data),
  /** Ketik nomor langsung; kontak dibuat bila nomor belum pernah chat. */
  addAiExcludedPhone: (phone: string) =>
    api.post<ApiResponse<Contact>>('/contacts/ai-excluded', { phone }).then(r => r.data.data),
  setAiDisabled: (id: string, disabled: boolean) =>
    api.patch<ApiResponse<Contact>>(`/contacts/${id}/ai`, { disabled }).then(r => r.data.data),
};

export const labelService = {
  list: () => api.get<ApiResponse<Label[]>>('/labels').then(r => r.data.data),
  create: (payload: { name: string; color: string }) =>
    api.post<ApiResponse<Label>>('/labels', payload).then(r => r.data.data),
  delete: (id: string) => api.delete(`/labels/${id}`),
};

export const userService = {
  list: () => api.get('/users').then(r => r.data.data),
  create: (payload: unknown) => api.post('/users', payload).then(r => r.data.data),
  update: (id: string, payload: unknown) => api.put(`/users/${id}`, payload).then(r => r.data.data),
  delete: (id: string) => api.delete(`/users/${id}`),
};

export const postService = {
  list: (params: { platform?: string; status?: string; page?: number; limit?: number } = {}) =>
    api.get<ApiResponse<{ posts: Post[]; total: number; page: number; limit: number }>>('/posts', { params }).then(r => r.data.data),
  get: (id: string) => api.get<ApiResponse<Post>>(`/posts/${id}`).then(r => r.data.data),
  create: (payload: { platform?: string; caption?: string; mediaUrls?: string[]; scheduledAt?: string; status?: string; channelId?: string }) =>
    api.post<ApiResponse<Post>>('/posts', payload).then(r => r.data.data),
  update: (id: string, payload: Partial<Post>) =>
    api.put<ApiResponse<Post>>(`/posts/${id}`, payload).then(r => r.data.data),
  delete: (id: string) => api.delete(`/posts/${id}`),
  /** Unggah gambar (JPG/PNG) atau video (MP4/MOV) → URL publik untuk Instagram. */
  uploadMedia: (files: File[]) => {
    const fd = new FormData();
    files.forEach(f => fd.append('files', f));
    return api.post<ApiResponse<{ url: string; type: 'image' | 'video'; size: number }[]>>('/posts/media', fd).then(r => r.data.data);
  },
  publishNow: (id: string) => api.post<ApiResponse<{ id: string; permalink: string }>>(`/posts/${id}/publish`).then(r => r.data.data),
  /** Pasang/campur musik ke video → video baru. Proses ffmpeg, bisa beberapa detik. */
  mixMusic: (payload: { videoUrl: string; trackId: string; startSec: number; musicVolume: number; keepOriginal: boolean; originalVolume: number }) =>
    api.post<ApiResponse<{ url: string; type: 'video' }>>('/posts/media/mix', payload, { timeout: 5 * 60_000 }).then(r => r.data.data),
  /** Gabungkan foto + musik menjadi video 9:16 untuk Reel. */
  reelFromPhotos: (payload: { imageUrls: string[]; secondsPerSlide: number; trackId?: string; startSec?: number; musicVolume?: number }) =>
    api.post<ApiResponse<{ url: string; type: 'video' }>>('/posts/media/reel', payload, { timeout: 5 * 60_000 }).then(r => r.data.data),
};

export const musicService = {
  list: () => api.get<ApiResponse<MusicTrack[]>>('/posts/music').then(r => r.data.data),
  upload: (file: File, meta: { title?: string; artist?: string } = {}) => {
    const fd = new FormData();
    fd.append('file', file);
    if (meta.title) fd.append('title', meta.title);
    if (meta.artist) fd.append('artist', meta.artist);
    return api.post<ApiResponse<MusicTrack>>('/posts/music', fd).then(r => r.data.data);
  },
  delete: (id: string) => api.delete(`/posts/music/${id}`),
  /** Rekomendasi: tren (tanpa parameter), per genre/mood (`tag`), atau pencarian (`q`). */
  catalog: (params: { q?: string; tag?: string; page?: number } = {}) =>
    api.get<ApiResponse<{ configured: boolean; tracks: CatalogTrack[] }>>('/posts/music/catalog', { params }).then(r => r.data.data),
  /** Simpan lagu katalog ke perpustakaan company → MusicTrack siap dipakai. */
  importCatalog: (id: string) =>
    api.post<ApiResponse<MusicTrack>>('/posts/music/catalog/import', { id }, { timeout: 2 * 60_000 }).then(r => r.data.data),
};

export const whatsappUnofficialService = {
  status: (channelId: string) =>
    api
      .get<ApiResponse<{ status: string; session?: { phone?: string | null; status?: string } | null }>>(
        `/whatsapp-unofficial/${channelId}/status`
      )
      .then(r => r.data.data),
  reconnect: (channelId: string) => api.post(`/whatsapp-unofficial/${channelId}/reconnect`),
  logout: (channelId: string) => api.post(`/whatsapp-unofficial/${channelId}/logout`),
};

export const analyticsService = {
  overview: () => api.get<ApiResponse<AnalyticsOverview>>('/analytics/overview').then(r => r.data.data),
  agents: () => api.get('/analytics/agents').then(r => r.data.data),
  channels: () => api.get('/analytics/channels').then(r => r.data.data),
};

export interface AiAgentPayload {
  name: string;
  description?: string | null;
  provider: AiProvider;
  model: string;
  apiKey?: string;
  systemPrompt?: string | null;
  welcomeMessage?: string | null;
  communicationStyle?: string | null;
  conversationFlow?: string | null;
  communicationRules?: string | null;
  additionalInstructions?: { id: string; content: string; pipeline?: string | null }[];
  followUpConfig?: AiFollowUpConfig;
  routingConfig?: AiRoutingConfig;
  temperature?: number;
  maxTokens?: number;
  isActive?: boolean;
}

export interface AiTestResponsePayload {
  agentId?: string;
  routingConfig?: AiRoutingConfig;
  provider?: AiProvider;
  model?: string;
  apiKey?: string;
  systemPrompt?: string;
  welcomeMessage?: string;
  communicationStyle?: string;
  conversationFlow?: string;
  communicationRules?: string;
  additionalInstructions?: { id: string; content: string; pipeline?: string | null }[];
  temperature?: number;
  maxTokens?: number;
  message: string;
  useKnowledge?: boolean;
  useMedia?: boolean;
  knowledge?: { title: string; content: string }[];
  /** Riwayat chat uji sebelumnya agar AI ingat konteks (mis. data diri). */
  history?: { role: 'user' | 'assistant'; content: string }[];
  /** Koreksi yang sedang diuji (belum disimpan). */
  extraKnowledge?: { title: string; content: string }[];
  /** Knowledge yang diabaikan saat uji (versi lama koreksi). */
  excludeKnowledgeId?: string;
  /** Minta AI menyusun ulang jawaban yang keliru. */
  correction?: { wrongAnswer: string; reason?: string; note?: string; mode?: 'answer' | 'rule' };
}

export const aiAgentService = {
  list: () => api.get<ApiResponse<AiAgent[]>>('/ai-agents').then(r => r.data.data),
  get: (id: string) => api.get<ApiResponse<AiAgent>>(`/ai-agents/${id}`).then(r => r.data.data),
  providers: () => api.get<ApiResponse<AiProviderInfo[]>>('/ai-agents/providers').then(r => r.data.data),
  models: (provider: AiProvider, apiKey?: string, agentId?: string) =>
    api.post<ApiResponse<string[]>>('/ai-agents/models', { provider, apiKey, agentId }).then(r => r.data.data),
  testConnection: (provider: AiProvider, apiKey?: string, agentId?: string) =>
    api.post<ApiResponse<{ ok: boolean; modelCount: number; models: string[] }>>('/ai-agents/test-connection', { provider, apiKey, agentId }).then(r => r.data.data),
  testResponse: (payload: AiTestResponsePayload) =>
    api.post<ApiResponse<AiTestResponseResult>>('/ai-agents/test-response', payload).then(r => r.data.data),
  create: (payload: AiAgentPayload) =>
    api.post<ApiResponse<AiAgent>>('/ai-agents', payload).then(r => r.data.data),
  update: (id: string, payload: Partial<AiAgentPayload>) =>
    api.put<ApiResponse<AiAgent>>(`/ai-agents/${id}`, payload).then(r => r.data.data),
  delete: (id: string) => api.delete(`/ai-agents/${id}`),
  evaluation: (id: string, days: number) =>
    api.get<ApiResponse<AiEvaluation>>(`/ai-agents/${id}/evaluation`, { params: { days } }).then(r => r.data.data),
  versions: (id: string) => api.get<ApiResponse<AiAgentVersion[]>>(`/ai-agents/${id}/versions`).then(r => r.data.data),
  evaluationReplies: (id: string, params: { days: number; filter: AiReplyFilter; search?: string; limit?: number }) =>
    api.get<ApiResponse<{ total: number; items: AiReplyItem[] }>>(`/ai-agents/${id}/evaluation/replies`, { params }).then(r => r.data.data),
  /** Satu balasan AI (dibuka dari jendela chat). messageId boleh bubble lanjutan. */
  evaluationReply: (id: string, messageId: string) =>
    api.get<ApiResponse<AiReplyItem>>(`/ai-agents/${id}/evaluation/replies/${messageId}`).then(r => r.data.data),
  evaluationContext: (id: string, messageId: string) =>
    api.get<ApiResponse<{ messages: AiReplyContextMessage[] }>>(`/ai-agents/${id}/evaluation/replies/${messageId}/context`).then(r => r.data.data),
  /** Nilai jawaban AI; verdict 'wrong' + correctAnswer → disimpan ke Basis pengetahuan sebagai Q&A. */
  reviewReply: (id: string, messageId: string, payload: AiReviewPayload = { verdict: 'ignored' }) =>
    api.post<ApiResponse<{ messageId: string; verdict: AiReviewVerdict; knowledgeId: string | null }>>(
      `/ai-agents/${id}/evaluation/review/${messageId}`, payload).then(r => r.data.data),

  /** Orkestrasi multi-agent: aturan serah terima + daftar agent lain sebagai tujuan. */
  orchestration: (id: string) =>
    api.get<ApiResponse<{ config: AiOrchestrationConfig; agents: { id: string; name: string; isActive: boolean; description?: string | null }[] }>>(
      `/ai-agents/${id}/orchestration`).then(r => r.data.data),
  saveOrchestration: (id: string, config: AiOrchestrationConfig) =>
    api.put<ApiResponse<AiOrchestrationConfig>>(`/ai-agents/${id}/orchestration`, config).then(r => r.data.data),

  /** Jadwal kerja AI agent. */
  getTokenSaver: (id: string) =>
    api.get<ApiResponse<{ config: AiTokenSaverConfig; stats: AiTokenSaverStats }>>(`/ai-agents/${id}/token-saver`).then(r => r.data.data),
  saveTokenSaver: (id: string, config: AiTokenSaverConfig) =>
    api.put<ApiResponse<{ config: AiTokenSaverConfig; stats: AiTokenSaverStats }>>(`/ai-agents/${id}/token-saver`, config).then(r => r.data.data),
  getSchedule: (id: string) =>
    api.get<ApiResponse<{ config: AiScheduleConfig; activeNow: boolean }>>(`/ai-agents/${id}/schedule`).then(r => r.data.data),
  saveSchedule: (id: string, config: AiScheduleConfig) =>
    api.put<ApiResponse<{ config: AiScheduleConfig; activeNow: boolean }>>(`/ai-agents/${id}/schedule`, config).then(r => r.data.data),

  /** Meniru gaya admin manusia. */
  getStyle: (id: string) =>
    api.get<ApiResponse<{ config: AiStyleConfig; sampleCount: number }>>(`/ai-agents/${id}/style`).then(r => r.data.data),
  saveStyle: (id: string, config: Partial<AiStyleConfig>) =>
    api.put<ApiResponse<AiStyleConfig>>(`/ai-agents/${id}/style`, config).then(r => r.data.data),
  analyzeStyle: (id: string) =>
    api.post<ApiResponse<{ profile: string; sampleCount: number }>>(`/ai-agents/${id}/style/analyze`).then(r => r.data.data),

  /** Saran Q&A dari balasan admin manusia (perlu disetujui sebelum masuk Basis pengetahuan). */
  learningSuggestions: (id: string, params: { status: AiLearningStatus; limit?: number; offset?: number }) =>
    api.get<ApiResponse<{ items: AiLearningSuggestion[]; total: number; pending: number }>>(`/ai-agents/${id}/learning`, { params }).then(r => r.data.data),
  approveSuggestion: (id: string, suggestionId: string, payload: { question: string; answer: string }) =>
    api.post<ApiResponse<AiLearningSuggestion>>(`/ai-agents/${id}/learning/${suggestionId}/approve`, payload).then(r => r.data.data),
  dismissSuggestion: (id: string, suggestionId: string) =>
    api.post<ApiResponse<AiLearningSuggestion>>(`/ai-agents/${id}/learning/${suggestionId}/dismiss`).then(r => r.data.data),
};

/** Upload gambar lepas → link URL publik (untuk ditempel di Knowledge / Pesan Sambutan). */
export const knowledgeFileService = {
  upload: (files: File[]) => {
    const fd = new FormData();
    files.forEach(file => fd.append('files', file));
    return api
      .post<ApiResponse<{ filename: string; url: string }[]>>('/knowledge-files', fd)
      .then(r => r.data.data);
  },
};

export const knowledgeService = {
  list: (agentId: string) => api.get<ApiResponse<AiKnowledge[]>>(`/ai-agents/${agentId}/knowledge`).then(r => r.data.data),
  create: (agentId: string, payload: { title: string; content: string }) =>
    api.post<ApiResponse<AiKnowledge>>(`/ai-agents/${agentId}/knowledge`, payload).then(r => r.data.data),
  update: (agentId: string, id: string, payload: { title?: string; content?: string }) =>
    api.put<ApiResponse<AiKnowledge>>(`/ai-agents/${agentId}/knowledge/${id}`, payload).then(r => r.data.data),
  delete: (agentId: string, id: string) => api.delete(`/ai-agents/${agentId}/knowledge/${id}`),

  /** Upload satu/beberapa gambar untuk knowledge yang sudah tersimpan. */
  addMedia: (agentId: string, knowledgeId: string, files: File[], altTexts?: string[]) => {
    const fd = new FormData();
    files.forEach(file => fd.append('files', file));
    if (altTexts?.length) fd.append('altTexts', JSON.stringify(altTexts));
    return api
      .post<ApiResponse<AiKnowledgeMedia[]>>(`/ai-agents/${agentId}/knowledge/${knowledgeId}/media`, fd)
      .then(r => r.data.data);
  },
  updateMedia: (
    agentId: string,
    knowledgeId: string,
    mediaId: string,
    payload: { altText?: string | null; description?: string | null }
  ) =>
    api
      .put<ApiResponse<AiKnowledgeMedia>>(
        `/ai-agents/${agentId}/knowledge/${knowledgeId}/media/${mediaId}`,
        payload
      )
      .then(r => r.data.data),
  deleteMedia: (agentId: string, knowledgeId: string, mediaId: string) =>
    api.delete(`/ai-agents/${agentId}/knowledge/${knowledgeId}/media/${mediaId}`),
};

export interface AiMediaPayload {
  title: string;
  mediaUrl: string;
  caption?: string;
  description?: string;
  keywords?: string;
  trigger?: AiMediaTrigger;
  isActive?: boolean;
}

export const aiMediaService = {
  list: (agentId: string) =>
    api.get<ApiResponse<AiMedia[]>>(`/ai-agents/${agentId}/media`).then(r => r.data.data),
  create: (agentId: string, payload: AiMediaPayload) =>
    api.post<ApiResponse<AiMedia>>(`/ai-agents/${agentId}/media`, payload).then(r => r.data.data),
  update: (agentId: string, mediaId: string, payload: Partial<AiMediaPayload>) =>
    api.put<ApiResponse<AiMedia>>(`/ai-agents/${agentId}/media/${mediaId}`, payload).then(r => r.data.data),
  delete: (agentId: string, mediaId: string) =>
    api.delete(`/ai-agents/${agentId}/media/${mediaId}`),
};

export type LeadSourcePayload = Pick<LeadSource, 'name' | 'keyword' | 'message' | 'phone' | 'color' | 'isActive'>;

export const leadSourceService = {
  list: () => api.get<ApiResponse<LeadSource[]>>('/lead-sources').then(r => r.data.data),
  create: (payload: LeadSourcePayload) => api.post<ApiResponse<LeadSource>>('/lead-sources', payload).then(r => r.data.data),
  update: (id: string, payload: Partial<LeadSourcePayload>) =>
    api.put<ApiResponse<LeadSource>>(`/lead-sources/${id}`, payload).then(r => r.data.data),
  delete: (id: string) => api.delete(`/lead-sources/${id}`),
  rescan: () => api.post<ApiResponse<{ scanned: number; matched: number }>>('/lead-sources/rescan').then(r => r.data),
  setForContact: (contactId: string, leadSourceId: string | null) =>
    api.put(`/lead-sources/contacts/${contactId}`, { leadSourceId }).then(r => r.data.data),
};
