export type UserRole = 'OWNER' | 'ADMIN' | 'AGENT';
export type ChannelType = 'WHATSAPP' | 'WHATSAPP_UNOFFICIAL' | 'INSTAGRAM' | 'FACEBOOK' | 'TIKTOK';
export type ConversationStatus = 'OPEN' | 'PENDING' | 'CLOSED';
export type MessageType = 'TEXT' | 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT' | 'REACTION' | 'TEMPLATE';
export type MessageStatus = 'PENDING' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
export type Direction = 'INBOUND' | 'OUTBOUND';

export interface Company {
  id: string;
  name: string;
  slug: string;
  email: string;
  phone?: string;
  logoUrl?: string;
  isActive: boolean;
  createdAt: string;
}

export interface User {
  id: string;
  companyId: string;
  name: string;
  email: string;
  role: UserRole;
  avatar?: string;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
  company?: Company;
}

export interface Channel {
  id: string;
  companyId: string;
  type: ChannelType;
  name: string;
  isActive: boolean;
  wabaId?: string;
  phoneNumberId?: string;
  verifyToken?: string;
  metadata?: Record<string, any>;
  sessionData?: string;
  createdAt: string;
  _count?: { conversations: number };
}

export interface Label {
  id: string;
  companyId: string;
  name: string;
  color: string;
}

export interface Contact {
  id: string;
  companyId: string;
  name: string;
  phone?: string;
  email?: string;
  avatar?: string;
  sourceChannel?: string;
  leadSourceId?: string | null;
  leadSourceAt?: string | null;
  leadSource?: { id: string; name: string; color: string } | null;
  firstContactDate: string;
  totalMessages: number;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface LeadSource {
  id: string;
  name: string;
  keyword: string;
  message: string;
  phone: string | null;
  color: string;
  isActive: boolean;
  createdAt: string;
  stats: { total: number; last30Days: number; won: number };
}

export interface Assignment {
  id: string;
  userId: string;
  user: Pick<User, 'id' | 'name' | 'avatar'>;
  assignedAt: string;
}

export interface ConversationLabel {
  labelId: string;
  label: Label;
}

export interface Conversation {
  id: string;
  companyId: string;
  channelId: string;
  contactId: string;
  status: ConversationStatus;
  isRead: boolean;
  lastMessage?: string;
  lastMessageAt?: string;
  /** AI | HUMAN | null (belum dibalas). */
  lastReplyBy?: 'AI' | 'HUMAN' | null;
  /** Cadangan data lama: AI | HUMAN (menetap). */
  handledBy?: 'AI' | 'HUMAN' | null;
  createdAt: string;
  contact: Contact;
  channel: Pick<Channel, 'id' | 'name' | 'type'>;
  labels: ConversationLabel[];
  assignments: Assignment[];
  _count?: { messages: number };
}

export interface Attachment {
  id: string;
  url: string;
  type: string;
  name?: string;
  size?: number;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId?: string;
  direction: Direction;
  type: MessageType;
  content?: string;
  mediaUrl?: string;
  fileName?: string;
  wamid?: string;
  status: MessageStatus;
  isRead: boolean;
  reactionEmoji?: string;
  sentAt: string;
  deliveredAt?: string;
  readAt?: string;
  sender?: Pick<User, 'id' | 'name' | 'avatar'>;
  attachments: Attachment[];
  /** Mis. { source: 'AI', aiAgentId, aiReview: { verdict } } untuk balasan AI. */
  metadata?: Record<string, any> | null;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: { total: number; page: number; limit: number; totalPages: number };
}

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
}

export interface AnalyticsOverview {
  total: number;
  open: number;
  closed: number;
  pending: number;
  today: number;
}

export type PostPlatform = 'INSTAGRAM' | 'TIKTOK';
export type PostStatus = 'DRAFT' | 'SCHEDULED' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED';

export interface PostOptions {
  postType: 'feed' | 'reel' | 'story';
  shareToFeed: boolean;
  coverUrl?: string;
  coverOffsetMs?: number;
  collaborators: string[];
  firstComment: string;
  commentsEnabled: boolean;
  isAiGenerated: boolean;
  altTexts: string[];
}

/** Lagu rekomendasi dari katalog musik (belum tersimpan di perpustakaan company). */
export interface CatalogTrack {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  image: string | null;
  previewUrl: string;
  license: string;
  nonCommercial: boolean;
}

export interface MusicTrack {
  id: string;
  title: string;
  artist: string | null;
  durationSec: number;
  url: string;
}

export interface Post {
  id: string;
  companyId: string;
  channelId?: string;
  platform: PostPlatform;
  mediaUrls: string[];
  caption?: string;
  scheduledAt?: string;
  publishedAt?: string;
  status: PostStatus;
  igContainerId?: string;
  igMediaId?: string;
  permalink?: string;
  zernioPostId?: string;
  errorMessage?: string;
  options?: PostOptions;
  createdAt: string;
}

export interface Notification {
  type: 'NEW_MESSAGE' | 'ASSIGNED' | 'CLOSED' | 'BROADCAST_PAUSED' | 'DEAL_SUGGESTION' | 'PAYMENT_PROOF' | 'DEAL_REMINDER' | 'AI_REPLY_FAILED';
  title: string;
  body: string;
  conversationId?: string;
  /** Halaman tujuan saat diklik (default: chat percakapan). */
  link?: string;
}

export type AiProvider = 'OPENAI' | 'ANTHROPIC' | 'GOOGLE' | 'GROQ';

/** Instruksi tambahan untuk AI. Pipeline kosong = semua pelanggan. */
export interface AiAdditionalInstruction {
  id: string;
  content: string;
  pipeline?: string | null;
}

export type AiFollowUpMode = 'TEMPLATE' | 'AI';

export interface AiFollowUpStep {
  id: string;
  delayMinutes: number;
  mode: AiFollowUpMode;
  message: string;
}

export interface AiFollowUpConfig {
  enabled: boolean;
  sendStartHour: number;
  sendEndHour: number;
  steps: AiFollowUpStep[];
}

export interface AiRoutingRule {
  id: string;
  name: string;
  enabled: boolean;
  keywords: string[];
  assignUserId: string | null;
  labelId: string | null;
  stageId: string | null;
  replyMessage: string | null;
  stopAi: boolean;
}

export interface AiRoutingConfig {
  rules: AiRoutingRule[];
  escalation: {
    enabled: boolean;
    keywords: string[];
    onAiUnsure: boolean;
    handoffMessage: string;
    assignUserId: string | null;
    labelId: string | null;
  };
  limits: { blockedKeywords: string[]; maxAiReplies: number };
}

export type AiReplyFlag = 'fallback' | 'no-knowledge' | 'repeated' | 'escalated' | 'negative';

export interface AiEvaluation {
  range: { days: number; since: string };
  totals: { aiMessages: number; replies: number; conversations: number; truncated: boolean };
  scores: {
    relevance: number | null;
    knowledgeUsage: number | null;
    escalationRate: number | null;
    responseRate: number | null;
    satisfaction: number | null;
    sentiment: { positive: number; negative: number };
    /** % jawaban yang dinilai admin "benar" dari semua yang sudah dinilai. */
    humanAccuracy: number | null;
  };
  reviews: { correct: number; wrong: number; corrected: number };
  flagCounts: Record<AiReplyFlag, number>;
  daily: { date: string; aiMessages: number; replies: number; flagged: number }[];
  versionStats: { version: number; replies: number; flagged: number; knowledge: number }[];
  flagged: AiReplyItem[];
}

export type AiReviewVerdict = 'correct' | 'wrong' | 'ignored';
export type AiWrongReason = 'wrong-info' | 'outdated' | 'incomplete' | 'off-topic' | 'tone' | 'other';
export type AiReplyFilter = 'flagged' | 'pending' | 'all' | 'wrong' | 'corrected' | 'correct';

export interface AiReplyReview {
  verdict: AiReviewVerdict;
  reason: AiWrongReason | null;
  note: string | null;
  correctAnswer: string | null;
  /** Id entri Q&A (atau dokumen instruksi) di Basis pengetahuan hasil koreksi. */
  knowledgeId: string | null;
  /** qa = jawaban Q&A, instruction = aturan di dokumen instruksi. */
  target: AiCorrectionTarget | null;
  at: string;
}

export type AiCorrectionTarget = 'qa' | 'instruction';

export type AiOrchestrationTrigger = 'keyword' | 'stage' | 'label';

export interface AiOrchestrationRule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: AiOrchestrationTrigger;
  keywords: string[];
  stageIds: string[];
  labelIds: string[];
  targetAgentId: string | null;
  transitionMessage: string;
}

export interface AiOrchestrationConfig {
  enabled: boolean;
  rules: AiOrchestrationRule[];
  maxHandoffs: number;
}

/** Agent yang sedang menangani percakapan (conversation.metadata.aiOrchestration). */
export interface AiOrchestrationState {
  activeAgentId: string;
  activeAgentName: string;
  since: string;
  handoffs: { from: string; fromName: string; to: string; toName: string; reason: string; at: string; by?: 'rule' | 'manual' }[];
}

export type AiLearningStatus = 'PENDING' | 'APPROVED' | 'DISMISSED';

/** Meniru gaya admin manusia: contoh balasan di prompt + profil gaya. */
export interface AiStyleConfig {
  useAdminExamples: boolean;
  maxExamples: number;
  profile: string;
  profileUpdatedAt: string | null;
}

/** Jadwal kerja AI agent. days[0] = Minggu … days[6] = Sabtu; end < start = lewat tengah malam. */
export interface AiScheduleDay {
  active: boolean;
  start: string;
  end: string;
}
export interface AiScheduleConfig {
  enabled: boolean;
  timezone: string;
  days: AiScheduleDay[];
}

/** Hemat Token per AI agent. */
export type AiTokenSaverMode = 'OFF' | 'BALANCED' | 'MAX' | 'CUSTOM';
export interface AiTokenSaverConfig {
  mode: AiTokenSaverMode;
  cacheOptimize: boolean;
  mediaOnlyRelevant: boolean;
  historyMessages: number;
  maxKnowledge: number;
  maxStyleExamples: number;
  backgroundModel: string | null;
}
export interface AiTokenSaverStats {
  calls: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  avgCachedTokens: number;
  costUsd: number;
}

/** Saran Q&A dari balasan admin manusia, menunggu persetujuan sebelum dipakai AI. */
export interface AiLearningSuggestion {
  id: string;
  conversationId: string;
  messageId: string;
  question: string;
  answer: string;
  status: AiLearningStatus;
  knowledgeId: string | null;
  reviewedAt: string | null;
  createdAt: string;
  contactName: string | null;
}

export interface AiReplyContextMessage {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  content: string;
  sentAt: string;
  fromAi: boolean;
  isTarget: boolean;
}

export interface AiReplyItem {
  messageId: string;
  conversationId: string;
  contactName: string | null;
  sentAt: string;
  question: string | null;
  answer: string;
  customerReply: string | null;
  knowledge: string[];
  version: number | null;
  flags: AiReplyFlag[];
  review: AiReplyReview | null;
}

export interface AiReviewPayload {
  verdict: AiReviewVerdict;
  reason?: AiWrongReason;
  note?: string;
  question?: string;
  correctAnswer?: string;
  target?: AiCorrectionTarget;
}

export interface AiAgentVersion {
  id: string;
  version: number;
  snapshot: Partial<AiAgent>;
  changedFields: string[] | null;
  createdBy: string | null;
  createdAt: string;
}

export interface AiAgent {
  id: string;
  companyId: string;
  name: string;
  description?: string | null;
  provider: AiProvider;
  model: string;
  systemPrompt?: string | null;
  welcomeMessage?: string | null;
  communicationStyle?: string | null;
  conversationFlow?: string | null;
  communicationRules?: string | null;
  additionalInstructions?: AiAdditionalInstruction[] | null;
  version?: number;
  temperature: number;
  maxTokens: number;
  isActive: boolean;
  followUpConfig?: AiFollowUpConfig | null;
  routingConfig?: AiRoutingConfig | null;
  hasApiKey: boolean;
  /** 4 karakter terakhir API key tersimpan (null bila tidak tersedia). */
  apiKeyLast4?: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: { knowledge: number };
}

export interface AiKnowledgeMedia {
  id: string;
  companyId: string;
  knowledgeId: string;
  filename: string;
  mimeType: string;
  fileSize: number;
  storagePath: string;
  publicUrl: string;
  altText?: string | null;
  description?: string | null;
  createdAt: string;
}

export interface AiKnowledge {
  id: string;
  companyId: string;
  aiAgentId: string;
  title: string;
  content: string;
  media?: AiKnowledgeMedia[];
  createdAt: string;
  updatedAt: string;
}

export type AiMediaTrigger = 'KEYWORD' | 'AI';

export interface AiMedia {
  id: string;
  companyId: string;
  aiAgentId: string;
  title: string;
  mediaUrl: string;
  caption?: string | null;
  description?: string | null;
  keywords?: string | null;
  trigger: AiMediaTrigger;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AiMediaAttachment {
  id: string;
  title: string;
  mediaUrl: string;
  caption?: string | null;
  type: 'IMAGE';
}

export interface AiTestResponseResult {
  reply: string;
  usedKnowledge: string[];
  usedMedia: string[];
  attachments: AiMediaAttachment[];
  usage?: { inputTokens?: number; outputTokens?: number };
}

export interface AiProviderInfo {
  id: AiProvider;
  name: string;
  description: string;
  keyPlaceholder: string;
  models: string[];
}
