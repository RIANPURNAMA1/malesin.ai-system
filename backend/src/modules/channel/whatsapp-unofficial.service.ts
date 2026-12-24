// Baileys v7 hanya ESM, dan dependensinya (whatsapp-rust-bridge) hanya punya
// kondisi "import" pada field "exports" — tidak bisa di-require() oleh proyek
// CommonJS (module: commonjs). Jadi nilainya dimuat lewat dynamic import()
// agar Node memakai loader ESM asli, bukan hasil transpile tsx ke CJS.
import type { WAMessage, WASocket, proto } from '@whiskeysockets/baileys';
import * as QRCode from 'qrcode';
import axios from 'axios';
import prisma from '../../config/database';
import { captureProfile } from '../contact/contact-profile';
import { getIO } from '../../sockets/socket.server';
import { contactService } from '../contact/contact.routes';
import { ConversationService } from '../conversation/conversation.service';
import logger from '../../utils/logger';
import { Boom } from '@hapi/boom';
import { existsSync, rmSync } from 'fs';
import path from 'path';

type BaileysModule = typeof import('@whiskeysockets/baileys');
let baileysModule: Promise<BaileysModule> | undefined;
function loadBaileys(): Promise<BaileysModule> {
  baileysModule ??= import('@whiskeysockets/baileys');
  return baileysModule;
}

// Versi WA Web yang di-bundle Baileys cepat kedaluwarsa. Kalau versinya basi,
// server WhatsApp menolak handshake dengan 405 "Connection Failure" dan QR
// tidak pernah muncul. Jadi selalu ambil versi terbaru (di-cache per proses).
type WAVersion = [number, number, number];
let cachedWAVersion: WAVersion | undefined;

async function resolveWAVersion(baileys: BaileysModule): Promise<WAVersion | undefined> {
  if (cachedWAVersion) return cachedWAVersion;
  try {
    const { version, isLatest } = await baileys.fetchLatestBaileysVersion();
    cachedWAVersion = version as WAVersion;
    logger.info(`Baileys WA Web version: ${cachedWAVersion.join('.')} (isLatest=${isLatest})`);
  } catch (err) {
    logger.warn('Gagal mengambil versi WA Web terbaru, memakai versi default Baileys', err);
  }
  return cachedWAVersion;
}

const conversationService = new ConversationService();
// Sesi Baileys disimpan di disk (bukan di database), relatif terhadap cwd backend.
const AUTH_DIR = path.resolve(process.cwd(), 'wa_auth_unofficial');
const QR_TIMEOUT = 60000;

type WaConnectionStatus = 'connecting' | 'connected' | 'disconnected';

interface ClientInstance {
  sock: WASocket;
  channelId: string;
  companyId: string;
  userId: string;
  /** True kalau socket ditutup sengaja (logout / reconnect manual) -> jangan auto-reconnect. */
  manualClose: boolean;
  reconnectAttempts: number;
  status: WaConnectionStatus;
  /** Jumlah ping watchdog yang gagal berturut-turut. */
  healthFailures?: number;
  healthCheckRunning?: boolean;
}

interface PersistedSession {
  status?: string;
  jid?: string | null;
  phone?: string | null;
  connectedAt?: string;
  updatedAt?: string;
}

// proto.WebMessageInfo.Status: 0=ERROR, 2=SERVER_ACK, 3=DELIVERY_ACK, 4=READ, 5=PLAYED
const WA_STATUS_MAP: Record<number, 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'> = {
  0: 'FAILED',
  2: 'SENT',
  3: 'DELIVERED',
  4: 'READ',
  5: 'READ',
};

function isLidJid(jid: string | null | undefined): boolean {
  return !!jid && jid.endsWith('@lid');
}

function isPnJid(jid: string | null | undefined): boolean {
  return !!jid && /(@s\.whatsapp\.net|@c\.us|@hosted)$/.test(jid);
}

/**
 * LID (Linked ID) BUKAN nomor telepon. Kalau LID diubah jadi "phone", kontak
 * akan tampil dengan nomor palsu seperti 96679965528158@lid. Jadi LID selalu
 * ditolak di sini.
 */
function jidToPhone(jid: string): string {
  if (!jid || isLidJid(jid)) return '';
  return jid
    .replace(/@s\.whatsapp\.net$/, '')
    .replace(/@c\.us$/, '')
    .replace(/@hosted$/, '')
    .replace(/:\d+$/, '');
}

function normalizePnJid(jid: string | null | undefined): string | null {
  if (!jid) return null;
  // Event lid-mapping.update kadang mengirim JID penuh, kadang hanya nomor.
  const candidate = /^\d+$/.test(jid) ? `${jid}@s.whatsapp.net` : jid;
  if (!isPnJid(candidate)) return null;
  const phone = jidToPhone(candidate);
  return phone ? `${phone}@s.whatsapp.net` : null;
}

/**
 * Chat WhatsApp modern bisa dialamatkan memakai LID (...@lid). Nomor asli
 * diambil dari key.remoteJidAlt (disediakan Baileys v7) atau dari pemetaan
 * LID->PN di signal repository sesi. Kalau tetap tidak ketemu, phone
 * dikembalikan kosong — lebih baik null daripada menyimpan LID sebagai nomor.
 */
async function resolveSenderJid(
  sock: WASocket,
  msg: WAMessage
): Promise<{ phone: string; lid: string | null }> {
  const rawJid = msg.key?.remoteJid || '';
  const altJid = msg.key?.remoteJidAlt;

  if (!isLidJid(rawJid)) {
    return {
      phone: jidToPhone(rawJid),
      lid: isLidJid(altJid) ? altJid! : null,
    };
  }

  const fromAlt = normalizePnJid(altJid);
  if (fromAlt) return { phone: jidToPhone(fromAlt), lid: rawJid };

  try {
    const pnJid = await sock.signalRepository.lidMapping.getPNForLID(rawJid);
    const fromStore = normalizePnJid(pnJid);
    if (fromStore) return { phone: jidToPhone(fromStore), lid: rawJid };
  } catch (err) {
    logger.warn(`Gagal resolve LID ${rawJid} ke nomor telepon`, err);
  }

  return { phone: '', lid: rawJid };
}

function getMessageBody(msg: WAMessage): string {
  const m = msg.message;
  if (!m) return '';
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return m.imageMessage.caption;
  if (m.videoMessage?.caption) return m.videoMessage.caption;
  if (m.documentWithCaptionMessage?.message?.documentMessage?.caption) return m.documentWithCaptionMessage.message.documentMessage.caption;
  if (m.buttonsResponseMessage?.selectedDisplayText) return m.buttonsResponseMessage.selectedDisplayText;
  if (m.listResponseMessage?.title) return m.listResponseMessage.title;
  if (m.templateButtonReplyMessage?.selectedDisplayText) return m.templateButtonReplyMessage.selectedDisplayText;
  return '';
}

function getMessageType(msg: WAMessage): string | null {
  const m = msg.message;
  if (!m) return null;
  if (m.imageMessage) return 'image';
  if (m.videoMessage) return 'video';
  if (m.audioMessage) return 'audio';
  if (m.documentMessage || m.documentWithCaptionMessage) return 'document';
  if (m.stickerMessage) return 'sticker';
  if (m.conversation || m.extendedTextMessage) return 'text';
  return null;
}

function getMediaMessage(msg: WAMessage): proto.Message.IImageMessage | proto.Message.IVideoMessage | proto.Message.IAudioMessage | proto.Message.IDocumentMessage | null {
  const m = msg.message;
  if (!m) return null;
  if (m.imageMessage) return m.imageMessage;
  if (m.videoMessage) return m.videoMessage;
  if (m.audioMessage) return m.audioMessage;
  if (m.documentMessage) return m.documentMessage;
  if (m.documentWithCaptionMessage?.message?.documentMessage) return m.documentWithCaptionMessage.message.documentMessage;
  return null;
}

/** Pesan dianggap baru kalau dikirim dalam beberapa menit terakhir. */
function isRecentMessage(msg: WAMessage, maxAgeMs = 5 * 60 * 1000): boolean {
  const timestamp = Number(msg.messageTimestamp || 0) * 1000;
  return timestamp > 0 && Date.now() - timestamp <= maxAgeMs;
}

class WhatsAppUnofficialService {
  private clients: Map<string, ClientInstance> = new Map();
  private reconnectTimers: Map<string, NodeJS.Timeout> = new Map();
  /** Channel yang sedang dalam proses connect/restore, supaya tidak dobel socket. */
  private connecting: Set<string> = new Set();
  /** Chat (JID) yang sudah di-subscribe presence-nya per channel. */
  private presenceSubscribed: Map<string, Set<string>> = new Map();

  private authDir(channelId: string) {
    return path.join(AUTH_DIR, channelId);
  }

  /** Sesi dianggap ada kalau file creds Baileys tersedia di disk. */
  hasSession(channelId: string) {
    return existsSync(path.join(this.authDir(channelId), 'creds.json'));
  }

  private watchdog?: NodeJS.Timeout;
  /** Naik setiap logout, untuk membatalkan start() yang masih berjalan. */
  private logoutEpoch: Map<string, number> = new Map();

  /**
   * Socket bisa mati tanpa event 'close' sehingga status tetap "connected"
   * tapi pesan tidak masuk. Periksa berkala dan paksa reconnect.
   */
  private ensureWatchdog() {
    if (this.watchdog) return;
    this.watchdog = setInterval(() => {
      for (const inst of [...this.clients.values()]) {
        if (inst.status !== 'connected' || inst.manualClose) continue;
        if (!inst.sock.ws?.isOpen) {
          this.forceReconnect(inst, 'socket tertutup padahal status connected');
          continue;
        }
        void this.checkHealth(inst);
      }
    }, 60000);
    this.watchdog.unref?.();
  }

  /**
   * Socket bisa tetap "open" tapi macet: server tidak lagi menjawab query
   * (log Baileys "timed out waiting for message") sehingga pesan tidak masuk.
   * Keep-alive bawaan Baileys hanya mencatat error tanpa reconnect, jadi
   * kirim ping sendiri dan paksa reconnect kalau gagal beberapa kali berturut.
   */
  private async checkHealth(inst: ClientInstance) {
    if (inst.healthCheckRunning) return;
    inst.healthCheckRunning = true;
    try {
      await inst.sock.query(
        {
          tag: 'iq',
          attrs: { id: inst.sock.generateMessageTag(), to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' },
          content: [{ tag: 'ping', attrs: {} }],
        },
        20000
      );
      inst.healthFailures = 0;
    } catch (err) {
      inst.healthFailures = (inst.healthFailures ?? 0) + 1;
      logger.warn(
        `Watchdog: ping WhatsApp ${inst.channelId} gagal (${inst.healthFailures}x): ${(err as Error)?.message}`
      );
      if (inst.healthFailures >= 2 && this.clients.get(inst.channelId) === inst && !inst.manualClose) {
        this.forceReconnect(inst, 'koneksi macet (ping tidak dijawab)');
      }
    } finally {
      inst.healthCheckRunning = false;
    }
  }

  private forceReconnect(inst: ClientInstance, reason: string) {
    logger.warn(`Watchdog: ${reason} pada channel ${inst.channelId}, reconnect`);
    inst.status = 'disconnected';
    // Tandai manualClose supaya event 'close' dari socket ini tidak memicu
    // reconnect kedua; reconnect dijadwalkan di sini.
    inst.manualClose = true;
    if (this.clients.get(inst.channelId) === inst) this.clients.delete(inst.channelId);
    try { inst.sock.end(new Error(`Watchdog: ${reason}`)); } catch {}
    void this.persistSession(inst.channelId, { status: 'disconnected' });
    getIO().to(`company:${inst.companyId}`).emit('wa-unofficial:status', { channelId: inst.channelId, status: 'disconnected' });
    this.scheduleReconnect(inst.channelId, inst.companyId, inst.userId, 1, true);
  }

  private clearReconnect(channelId: string) {
    const timer = this.reconnectTimers.get(channelId);
    if (timer) {
      clearTimeout(timer);
      this.reconnectTimers.delete(channelId);
    }
  }

  private scheduleReconnect(
    channelId: string,
    companyId: string,
    userId: string,
    attempt: number,
    immediate = false
  ) {
    if (this.reconnectTimers.has(channelId)) return;
    const delay = immediate ? 500 : Math.min(30000, 2000 * 2 ** Math.min(attempt, 4));
    logger.info(`Menjadwalkan reconnect WhatsApp ${channelId} dalam ${delay}ms (percobaan ${attempt})`);

    const timer = setTimeout(() => {
      this.reconnectTimers.delete(channelId);
      const current = this.clients.get(channelId);
      if (current?.sock?.ws?.isOpen) return;

      void this.start(channelId, companyId, userId, true, false).catch((err) => {
        logger.warn(`Reconnect WhatsApp gagal (percobaan ${attempt}): ${channelId}`, err);
        this.scheduleReconnect(channelId, companyId, userId, attempt + 1);
      });
    }, delay);

    this.reconnectTimers.set(channelId, timer);
  }

  /** Simpan status/identitas device ke kolom Channel.sessionData (bukan kredensial). */
  private async persistSession(channelId: string, data: Partial<PersistedSession>) {
    try {
      const channel = await prisma.channel.findUnique({
        where: { id: channelId },
        select: { sessionData: true },
      });

      let previous: PersistedSession = {};
      if (channel?.sessionData) {
        try { previous = JSON.parse(channel.sessionData) as PersistedSession; } catch { /* ignore */ }
      }

      await prisma.channel.update({
        where: { id: channelId },
        data: {
          sessionData: JSON.stringify({
            ...previous,
            ...data,
            updatedAt: new Date().toISOString(),
          }),
        },
      });
    } catch (err) {
      logger.warn(`Gagal menyimpan sessionData channel ${channelId}`, err);
    }
  }

  async initQR(channelId: string, companyId: string, userId: string): Promise<{ qr: string | null }> {
    this.clearReconnect(channelId);
    const existing = this.clients.get(channelId);
    if (existing) {
      existing.manualClose = true;
      try { existing.sock.end(new Error('Reconnecting')); } catch {}
      this.clients.delete(channelId);
    }
    return this.start(channelId, companyId, userId, false, true);
  }

  /**
   * Pulihkan sesi yang sudah ada tanpa menampilkan QR. Dipakai saat server
   * restart atau saat halaman channel dibuka lagi, supaya device yang sudah
   * terhubung tidak tampil "kosong/disconnected".
   */
  async ensureConnected(channelId: string, companyId: string, userId: string): Promise<void> {
    if (this.clients.has(channelId) || this.reconnectTimers.has(channelId) || this.connecting.has(channelId)) {
      return;
    }
    if (!this.hasSession(channelId)) return;

    this.connecting.add(channelId);
    try {
      await this.start(channelId, companyId, userId, true, false);
    } catch (err) {
      logger.warn(`Gagal memulihkan sesi WhatsApp ${channelId}`, err);
    } finally {
      this.connecting.delete(channelId);
    }
  }

  /** Restore semua sesi WhatsApp Unofficial yang kredensialnya masih ada di disk. */
  async restoreAll(): Promise<void> {
    const channels = await prisma.channel.findMany({
      where: { type: 'WHATSAPP_UNOFFICIAL' },
      select: { id: true, companyId: true },
    });

    const withSession = channels.filter((ch) => this.hasSession(ch.id));
    if (!withSession.length) {
      logger.info('Tidak ada sesi WhatsApp Unofficial yang perlu dipulihkan');
      return;
    }

    logger.info(`Memulihkan ${withSession.length} sesi WhatsApp Unofficial...`);

    await Promise.allSettled(
      withSession.map(async (ch) => {
        const owner = await prisma.user.findFirst({
          where: { companyId: ch.companyId, role: 'OWNER', isActive: true },
          select: { id: true },
        });
        await this.ensureConnected(ch.id, ch.companyId, owner?.id || '');
      })
    );
  }

  private async start(
    channelId: string,
    companyId: string,
    userId: string,
    isReconnect = false,
    allowQR = true
  ): Promise<{ qr: string | null }> {
    // Kalau logout terjadi saat start ini masih menunggu (async), batalkan
    // supaya sesi yang baru di-logout tidak hidup lagi.
    const epoch = this.logoutEpoch.get(channelId) ?? 0;
    const logoutHappened = () => (this.logoutEpoch.get(channelId) ?? 0) !== epoch;

    const channel = await prisma.channel.findUnique({ where: { id: channelId } });
    if (!channel) throw new Error('Channel not found');

    const io = getIO();

    const baileys = await loadBaileys();
    const { makeWASocket, useMultiFileAuthState, Browsers, DisconnectReason } = baileys;
    const version = await resolveWAVersion(baileys);
    const authDir = this.authDir(channelId);
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    if (logoutHappened()) {
      try { rmSync(authDir, { recursive: true, force: true }); } catch {}
      throw new Error('Logout dibatalkan: sesi dihentikan');
    }

    let qrReject: ((err: Error) => void) | null = null;
    let qrDisplayed = false;
    let settled = false;

    return new Promise<{ qr: string | null }>((resolve, reject) => {
      const settle = (result: { qr: string | null }) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        qrReject = null;
        reject(err);
      };
      qrReject = fail;

      const timeout = setTimeout(() => {
        fail(new Error(`Timeout waiting for QR code (${QR_TIMEOUT / 1000}s)`));
      }, QR_TIMEOUT);

      const sock = makeWASocket({
        auth: state,
        version,
        browser: Browsers.windows('Chrome'),
        emitOwnEvents: false,
        generateHighQualityLinkPreview: false,
        syncFullHistory: false,
        fireInitQueries: true,
        markOnlineOnConnect: true,
      });

      const instance: ClientInstance = {
        sock,
        channelId,
        companyId,
        userId,
        manualClose: false,
        reconnectAttempts: isReconnect ? 1 : 0,
        status: 'connecting',
      };
      this.clients.set(channelId, instance);
      this.ensureWatchdog();

      sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr, isNewLogin } = update;

        logger.info(
          `connection.update channel=${channelId} connection=${connection} hasQr=${!!qr} isNewLogin=${!!isNewLogin}`
        );

        if (qr) {
          clearTimeout(timeout);

          // Saat restore/reconnect otomatis kita tidak ingin menunggu scan QR.
          // Kalau creds ternyata tidak valid, tandai disconnected dan berhenti;
          // user bisa pairing ulang lewat tombol Reconnect.
          if (!allowQR) {
            logger.warn(`Sesi WhatsApp ${channelId} tidak valid, perlu pairing ulang`);
            instance.manualClose = true;
            try { sock.end(new Error('Pairing required')); } catch {}
            if (this.clients.get(channelId) === instance) this.clients.delete(channelId);
            void this.persistSession(channelId, { status: 'disconnected' });
            io.to(`company:${companyId}`).emit('wa-unofficial:status', { channelId, status: 'disconnected' });
            settle({ qr: null });
            return;
          }

          qrDisplayed = true;
          QRCode.toDataURL(qr, { width: 300, margin: 2 })
            .then((qrDataUrl) => {
              io.to(`user:${userId}`).emit('wa-unofficial:qr', { channelId, qr: qrDataUrl });
              settle({ qr: qrDataUrl });
            })
            .catch((err) => fail(err as Error));
        }

        if (connection === 'open') {
          clearTimeout(timeout);
          instance.reconnectAttempts = 0;
          instance.status = 'connected';

          const jid = sock.user?.id || null;
          const phone = jid ? jidToPhone(jid) : null;
          void this.persistSession(channelId, {
            status: 'connected',
            jid,
            phone,
            connectedAt: new Date().toISOString(),
          });
          io.to(`user:${userId}`).emit('wa-unofficial:ready', { channelId });
          io.to(`company:${companyId}`).emit('wa-unofficial:status', { channelId, status: 'connected' });
          logger.info(`WhatsApp Unofficial ready: ${channelId} (${phone || 'unknown'})`);
          settle({ qr: null }); // sudah login pakai creds lama, tidak perlu QR
          void this.syncContacts(channelId, companyId);
        }

        if (connection === 'close') {
          clearTimeout(timeout);
          // Socket baru saat reconnect -> presence harus di-subscribe ulang.
          this.presenceSubscribed.delete(channelId);
          const boomErr = lastDisconnect?.error as Boom | undefined;
          const statusCode = boomErr?.output?.statusCode;
          const errMsg = boomErr?.message || 'Connection closed';
          logger.warn(`WhatsApp Unofficial disconnected: ${channelId} code=${statusCode} msg=${errMsg}`);

          // 515 = pairing QR berhasil, server minta koneksi di-restart.
          // Tanpa reconnect di sini, sesi berhenti tepat setelah scan QR dan
          // tidak pernah sampai status "open"/terhubung.
          const isRestartRequired = statusCode === DisconnectReason.restartRequired;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;
          // 440 = sesi yang sama dibuka di proses/server lain. Kalau tetap
          // di-reconnect, dua backend saling menendang tanpa henti dan pesan
          // masuk ke salah satunya saja. Berhenti dan beri tahu user.
          const isReplaced = statusCode === DisconnectReason.connectionReplaced;
          if (isReplaced) {
            logger.error(`Sesi WhatsApp ${channelId} dipakai di tempat lain (conflict 440). Auto-reconnect dihentikan.`);
            instance.manualClose = true;
            io.to(`user:${userId}`).emit('wa-unofficial:error', {
              channelId,
              error: 'Sesi WhatsApp dipakai di server/perangkat lain. Hubungkan ulang dari satu tempat saja.',
            });
          }

          // Kalau socket ini sudah digantikan socket baru (mis. reconnect manual),
          // abaikan event close-nya supaya tidak menimpa status "connected".
          if (this.clients.get(channelId) !== instance && !isLoggedOut) {
            logger.info(`Abaikan close dari socket lama: ${channelId}`);
            settle({ qr: null });
            return;
          }

          instance.status = isRestartRequired ? 'connecting' : 'disconnected';

          if (isLoggedOut) {
            // Sesi tidak valid lagi: buang creds supaya scan berikutnya bersih.
            instance.manualClose = true;
            try { rmSync(authDir, { recursive: true, force: true }); } catch {}
          }

          if (this.clients.get(channelId) === instance) this.clients.delete(channelId);

          if (isRestartRequired) {
            logger.info(`Pairing OK, reconnect otomatis: ${channelId}`);
            settle({ qr: null });
            this.scheduleReconnect(channelId, companyId, userId, 0, true);
            return;
          }

          if (isLoggedOut || instance.manualClose) {
            void this.persistSession(channelId, { status: 'disconnected' });
            io.to(`company:${companyId}`).emit('wa-unofficial:status', { channelId, status: 'disconnected' });
            if (!isReconnect && qrReject && !qrDisplayed) {
              qrReject(new Error(errMsg));
            } else {
              settle({ qr: null });
            }
            return;
          }

          // Putus koneksi tak terduga (jaringan, HP offline, dll):
          // jangan biarkan device mati permanen, coba reconnect dengan backoff.
          if (!isReconnect && qrReject && !qrDisplayed) {
            qrReject(new Error(errMsg));
          } else if (qrDisplayed) {
            io.to(`user:${userId}`).emit('wa-unofficial:error', { channelId, error: errMsg });
          }

          void this.persistSession(channelId, { status: 'disconnected' });
          io.to(`company:${companyId}`).emit('wa-unofficial:status', { channelId, status: 'disconnected' });
          settle({ qr: null });
          this.scheduleReconnect(channelId, companyId, userId, instance.reconnectAttempts + 1);
        }
      });

      // Jangan tulis creds setelah socket ditutup sengaja (logout), kalau tidak
      // file creds.json muncul lagi dan sesi dipulihkan otomatis.
      sock.ev.on('creds.update', () => {
        if (instance.manualClose || logoutHappened()) return;
        void saveCreds();
      });

      // Mapping LID -> nomor asli tidak selalu tersedia saat pesan pertama
      // masuk. Kalau WhatsApp kemudian mengirim mapping-nya, perbarui kontak
      // yang sebelumnya tersimpan hanya dengan LID.
      sock.ev.on('lid-mapping.update', ({ lid, pn }) => {
        void this.applyLidMapping(companyId, lid, pn).catch((err) =>
          logger.warn(`Gagal menerapkan LID mapping ${lid} -> ${pn}`, err)
        );
      });

      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        for (const msg of messages) {
          const jid = msg.key?.remoteJid;
          logger.info(
            `messages.upsert channel=${channelId} type=${type} jid=${jid} fromMe=${!!msg.key?.fromMe} hasMessage=${!!msg.message} stub=${msg.messageStubType ?? '-'}`
          );
          if (!jid) continue;
          if (jid.endsWith('@g.us') || jid.endsWith('@broadcast')) continue;

          // 'notify' = pesan baru realtime (termasuk yang dikirim dari HP).
          // 'append' = history sync / pesan tertunda; hanya ambil yang masih
          // baru supaya aktivitas dari HP tetap masuk tanpa membanjiri inbox
          // dengan riwayat lama.
          if (type !== 'notify' && !isRecentMessage(msg)) continue;

          await this.handleMessage(channelId, companyId, sock, msg);
        }
      });

      // Status "sedang mengetik" dari customer diteruskan ke dashboard secara
      // realtime, jadi aktivitas di HP ikut terlihat di sini.
      sock.ev.on('presence.update', ({ id, presences }) => {
        for (const presence of Object.values(presences)) {
          void this.handlePresence(companyId, channelId, id, presence.lastKnownPresence).catch((err) =>
            logger.warn(`Gagal memproses presence ${id}`, err)
          );
        }
      });

      // Centang pesan keluar (terkirim/dibaca) juga berlaku untuk pesan yang
      // dikirim dari HP, bukan hanya dari aplikasi ini.
      sock.ev.on('messages.update', async (updates) => {
        for (const { key, update } of updates) {
          if (!key?.fromMe || !key.id) continue;
          const status = WA_STATUS_MAP[update.status as number];
          if (!status) continue;
          await this.syncMessageStatus(companyId, key.id, status).catch((err) =>
            logger.warn(`Gagal update status pesan ${key.id}`, err)
          );
        }
      });
    });
  }

  /**
   * Saat mapping LID -> PN baru tersedia, lengkapi kontak yang masih hanya
   * punya LID. Nomor asli hanya dipasang kalau belum dipakai kontak lain.
   */
  private async applyLidMapping(companyId: string, lid: string, pn: string) {
    const pnJid = normalizePnJid(pn);
    if (!pnJid || !isLidJid(lid)) return;
    const phone = jidToPhone(pnJid);

    const contacts = await prisma.contact.findMany({
      where: {
        companyId,
        OR: [
          { metadata: { path: '$.lid', equals: lid } },
          { metadata: { path: '$.remoteJid', equals: lid } },
          // Data lama: LID sempat tersimpan sebagai whatsappId / phone.
          { metadata: { path: '$.whatsappId', equals: lid } },
          { phone: lid },
        ],
      },
    });

    for (const contact of contacts) {
      const owner = await prisma.contact.findFirst({
        where: { companyId, phone, id: { not: contact.id } },
      });
      if (owner) continue;

      const existingMeta = (contact.metadata as Record<string, unknown> | null) || {};
      await prisma.contact.update({
        where: { id: contact.id },
        data: {
          phone,
          metadata: { ...existingMeta, whatsappId: pnJid, lid, remoteJid: lid } as any,
        },
      });
      logger.info(`LID mapping diterapkan: ${lid} -> ${phone} (contact ${contact.id})`);
    }
  }

  /**
   * Menangani pesan baru dua arah secara realtime:
   * - INBOUND  : pesan masuk dari customer.
   * - OUTBOUND : pesan yang dikirim dari HP / device lain milik akun ini,
   *              supaya aktivitas di HP ikut tampil di inbox.
   * Pesan yang dikirim dari aplikasi ini tidak di-echo Baileys
   * (emitOwnEvents: false), jadi tidak akan duplikat.
   */
  async handleMessage(channelId: string, companyId: string, sock: WASocket, msg: WAMessage) {
    try {
      const msgId = msg.key?.id;
      if (!msgId) return;

      const isOutbound = !!msg.key?.fromMe;
      const rawJid = msg.key!.remoteJid!;
      // Saluran WhatsApp (Channel/newsletter) bukan chat pelanggan: abaikan.
      if (rawJid.endsWith('@newsletter')) return;
      const { phone, lid } = await resolveSenderJid(sock, msg);

      // Chat antar sesama nomor yang terhubung: kedua socket melihat ID pesan
      // yang sama (keluar di pengirim, masuk di penerima). Salinan masuknya
      // diberi wamid ber-scope channel supaya tidak dianggap duplikat.
      const fromOwnChannel = !isOutbound && this.isOwnNumber(companyId, channelId, phone, rawJid);
      const wamid = fromOwnChannel ? `${msgId}:${channelId}` : msgId;

      // Idempoten: pesan yang sama bisa dikirim ulang saat reconnect.
      const duplicated = await prisma.message.findUnique({
        where: { wamid },
        select: { id: true },
      });
      if (duplicated) return;
      // Pastikan WhatsApp mengirim status typing untuk chat ini.
      void this.subscribePresence(channelId, sock, rawJid);
      // pushName pada pesan fromMe adalah nama akun kita sendiri, bukan customer.
      const pushName = isOutbound ? '' : msg.pushName || '';
      const senderName = pushName || phone || 'Unknown';

      // whatsappId selalu PN kalau diketahui supaya balasan memakai nomor asli.
      // Identitas percakapan tetap memakai LID/JID asli, jadi pesan berikutnya
      // tetap nyambung walau nomor belum ketemu.
      const whatsappId = phone ? `${phone}@s.whatsapp.net` : rawJid;
      const metadata: Record<string, unknown> = { whatsappId, remoteJid: rawJid };
      if (lid) metadata.lid = lid;

      const existingContact = await prisma.contact.findFirst({
        where: {
          companyId,
          OR: [
            { metadata: { path: '$.whatsappId', equals: whatsappId } },
            ...(lid ? [{ metadata: { path: '$.lid', equals: lid } }] : []),
            // Data lama: LID pernah tersimpan sebagai whatsappId / phone.
            ...(lid ? [{ metadata: { path: '$.whatsappId', equals: lid } }] : []),
            ...(phone ? [{ phone }] : []),
            // Sengaja TIDAK mencocokkan lewat nama: nama WhatsApp tidak unik.
            // Dua pelanggan bernama sama dulu tergabung ke satu percakapan, sehingga
            // pelanggan baru ikut membawa konteks (mis. pembayaran) pelanggan lama.
          ],
        },
      });

      let dbContact;
      if (existingContact) {
        const phoneOwner = phone
          ? await prisma.contact.findFirst({
              where: { companyId, phone, id: { not: existingContact.id } },
            })
          : null;

        const existingMeta = (existingContact.metadata as Record<string, unknown> | null) || {};
        const nextPhone = phone && !phoneOwner
          ? phone
          : existingContact.phone?.includes('@lid') && !phone
            ? null
            : undefined;

        dbContact = await prisma.contact.update({
          where: { id: existingContact.id },
          data: {
            ...(nextPhone !== undefined ? { phone: nextPhone } : {}),
            ...(!isOutbound && senderName !== 'Unknown' ? { name: senderName } : {}),
            metadata: { ...existingMeta, ...metadata } as any,
            ...(isOutbound ? {} : { totalMessages: { increment: 1 } }),
          },
        });
      } else if (phone) {
        dbContact = await contactService.upsertByPhone(companyId, phone, {
          name: senderName,
          sourceChannel: 'WHATSAPP_UNOFFICIAL',
        });
        await prisma.contact.update({
          where: { id: dbContact.id },
          data: { metadata: metadata as any },
        });
      } else {
        // Nomor belum diketahui: simpan sebagai kontak berbasis LID (phone null),
        // jangan pakai LID sebagai nomor telepon.
        dbContact = await prisma.contact.create({
          data: {
            companyId,
            phone: null,
            name: senderName,
            sourceChannel: 'WHATSAPP_UNOFFICIAL',
            metadata: metadata as any,
            totalMessages: isOutbound ? 0 : 1,
          },
        });
      }

      const conversation = await conversationService.findOrCreateByContact(companyId, channelId, dbContact.id);

      let type = 'TEXT';
      let content = getMessageBody(msg) || undefined;
      let mediaUrl: string | undefined;
      let fileName: string | undefined;

      const baileysType = getMessageType(msg);
      const mediaPart = getMediaMessage(msg);

      // Reaction / protocol (hapus, edit, read receipt) bukan pesan chat.
      if (!baileysType && !content) {
        // Pesan kosong karena gagal didekripsi (Bad MAC / No session) terlihat
        // di sini; tanpa log ini pesan hilang tanpa jejak.
        logger.warn(
          `Pesan diabaikan (tanpa isi/tipe tidak dikenal) channel=${channelId} id=${msgId} jid=${rawJid} hasMessage=${!!msg.message} stub=${msg.messageStubType ?? '-'} params=${JSON.stringify(msg.messageStubParameters ?? [])}`
        );
        return;
      }

      if (mediaPart && baileysType) {
        try {
          const { downloadMediaMessage } = await loadBaileys();
          const buffer = await downloadMediaMessage(msg, 'buffer', {});
          mediaUrl = buffer.toString('base64');
          if (baileysType === 'image') type = 'IMAGE';
          else if (baileysType === 'video') type = 'VIDEO';
          else if (baileysType === 'audio') type = 'AUDIO';
          else if (baileysType === 'document') {
            type = 'DOCUMENT';
            fileName = (mediaPart as proto.Message.IDocumentMessage).fileName || undefined;
          }
        } catch {
          logger.warn(`Failed to download media for message ${msg.key?.id}`);
        }
      }

      if (baileysType === 'sticker') type = 'TEXT';

      const sentAt = msg.messageTimestamp
        ? new Date(Number(msg.messageTimestamp) * 1000)
        : new Date();

      const message = await prisma.message.create({
        data: {
          conversationId: conversation.id,
          direction: isOutbound ? 'OUTBOUND' : 'INBOUND',
          type: type as any,
          content,
          mediaUrl,
          fileName,
          wamid,
          status: isOutbound ? 'SENT' : 'DELIVERED',
          isRead: isOutbound,
          sentAt: Number.isNaN(sentAt.getTime()) ? new Date() : sentAt,
          // Pesan keluar yang masuk lewat event ini diketik langsung dari HP.
          ...(isOutbound ? { metadata: { source: 'DEVICE' } } : {}),
        },
        include: { attachments: true },
      });

      await prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          lastMessage: content || fileName || 'Media',
          lastMessageAt: message.sentAt,
          ...(isOutbound ? {} : { isRead: false, status: 'OPEN' }),
        },
      });

      const io = getIO();
      const fullConversation = await prisma.conversation.findUnique({
        where: { id: conversation.id },
        include: {
          contact: true,
          channel: { select: { id: true, name: true, type: true } },
          labels: { include: { label: true } },
          assignments: { where: { unassignedAt: null }, include: { user: { select: { id: true, name: true } } } },
          _count: { select: { messages: { where: { isRead: false, direction: 'INBOUND' } } } },
        },
      });

      io.to(`company:${companyId}`).emit('message:new', { conversationId: conversation.id, message });
      io.to(`company:${companyId}`).emit('conversation:updated', fullConversation);
      // Pesan keluar yang terlihat di sini dikirim dari HP / device lain (balasan
      // dari aplikasi tidak di-echo), berarti manusia sedang menangani chat ini.
      if (isOutbound) {
        void import('../ai-agent/ai-takeover').then(m => m.markHumanActivity(conversation.id)).catch(() => undefined);
        void import('../conversation/conversation-tracking').then(m => m.trackOutbound(conversation.id, 'DEVICE', content, message.id)).catch(() => undefined);
      }
      if (!isOutbound) {
        // Pipeline CRM: lead baru / aktivitas / pembacaan AI (bukan grup & bukan nomor sendiri).
        if (!fromOwnChannel && !/@(g\.us|broadcast)$/i.test(rawJid)) {
          void import('../crm/pipeline.automation')
            .then(m => m.onInbound({ companyId, contactId: dbContact.id, conversationId: conversation.id, text: content }))
            // Gambar/PDF dari pelanggan: kemungkinan bukti pembayaran → AI baca, kode cek nominal, jadi saran closing.
            // Setelah onInbound, supaya deal yang sudah Batal dibuka lagi lebih dulu.
            .then(async () => {
              if (type !== 'IMAGE' && type !== 'DOCUMENT') return;
              const m = await import('../crm/payment-proof.service');
              await m.onInboundImage({ companyId, contactId: dbContact.id, conversationId: conversation.id, messageId: message.id });
            })
            .catch(() => undefined);
          // Sumber lead: kata kunci dari link wa.me di pesan pelanggan.
          void import('../lead-source/lead-source.service')
            .then(m => m.leadSourceService.detect({ companyId, contactId: dbContact.id, text: content }))
            .catch(() => undefined);
          // Data diri (nama, usia, kota, pendidikan) dari formulir yang diisi pelanggan.
          void captureProfile({ companyId, contactId: dbContact.id, conversationId: conversation.id, text: content });
        }
        io.to(`company:${companyId}`).emit('notification', {
          type: 'NEW_MESSAGE',
          title: `Pesan baru dari ${senderName || phone}`,
          body: content || 'Media message',
          conversationId: conversation.id,
        });

        // Auto-reply AI Agent untuk pesan teks masuk (bukan grup). Dynamic
        // import dipakai supaya tidak ada circular import dengan message service.
        // Pesan dari nomor sendiri yang juga terhubung tidak dibalas AI agar
        // dua agent tidak saling balas tanpa henti.
        if (!fromOwnChannel && type === 'TEXT' && content?.trim() && !/@(g\.us|broadcast)$/i.test(rawJid)) {
          // Keyword STOP/MULAI ditangani sistem broadcast (AI tidak membalas);
          // pesan lain dicatat sebagai respons campaign.
          void import('../broadcast/broadcast.inbound')
            .then(m => m.handleBroadcastInbound({ companyId, contactId: dbContact.id, conversationId: conversation.id, text: content }))
            .then(handled => (handled ? null : import('../ai-agent/ai-auto-reply.service')))
            .then(mod =>
              mod?.aiAutoReplyService.maybeAutoReply({
                companyId,
                channelId,
                conversationId: conversation.id,
                text: content,
                remoteJid: rawJid,
              })
            )
            .catch(err => logger.error('AI auto-reply failed', err));
        }
      }
    } catch (err) {
      logger.error('WhatsApp Unofficial message handling error', err);
    }
  }

  /** True kalau pengirim adalah nomor WA lain milik company yang sama yang sedang terhubung. */
  private isOwnNumber(companyId: string, channelId: string, phone: string, rawJid: string): boolean {
    const bareJid = rawJid.replace(/:\d+@/, '@');
    for (const c of this.clients.values()) {
      if (c.companyId !== companyId || c.channelId === channelId || !c.sock.user) continue;
      const { id, lid } = c.sock.user as { id: string; lid?: string };
      if ((phone && jidToPhone(id) === phone) || (lid && lid.replace(/:\d+@/, '@') === bareJid)) return true;
    }
    return false;
  }

  /**
   * Teruskan indikator "sedang mengetik/merekam" dari customer ke dashboard
   * secara realtime supaya aktivitas di HP ikut terlihat.
   */
  private async handlePresence(
    companyId: string,
    channelId: string,
    jid: string,
    presence: string | undefined
  ) {
    if (!jid || jid.endsWith('@g.us') || jid.endsWith('@broadcast')) return;

    const phone = jidToPhone(jid);
    const contact = await prisma.contact.findFirst({
      where: {
        companyId,
        OR: [
          { metadata: { path: '$.remoteJid', equals: jid } },
          ...(phone
            ? [
                { metadata: { path: '$.whatsappId', equals: `${phone}@s.whatsapp.net` } },
                { phone },
              ]
            : []),
        ],
      },
      select: { id: true },
    });
    if (!contact) return;

    // Percakapan terbaru (yang tampil di inbox), bukan sembarang percakapan lama.
    const conversation = await prisma.conversation.findFirst({
      where: { companyId, channelId, contactId: contact.id },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      select: { id: true },
    });
    if (!conversation) return;

    getIO().to(`company:${companyId}`).emit('message:typing', {
      conversationId: conversation.id,
      isTyping: presence === 'composing' || presence === 'recording',
    });
  }

  /** Subscribe presence sekali per chat supaya WhatsApp mengirim event typing. */
  private async subscribePresence(channelId: string, sock: WASocket, jid: string) {
    let subscribed = this.presenceSubscribed.get(channelId);
    if (!subscribed) {
      subscribed = new Set();
      this.presenceSubscribed.set(channelId, subscribed);
    }
    if (subscribed.has(jid)) return;

    subscribed.add(jid);
    try {
      await sock.presenceSubscribe(jid);
    } catch (err) {
      subscribed.delete(jid);
      logger.warn(`Gagal subscribe presence ${jid}`, err);
    }
  }

  /** Update status pesan keluar (centang) dan beri tahu frontend secara realtime. */
  private async syncMessageStatus(
    companyId: string,
    wamid: string,
    status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'
  ) {
    const { applyMessageStatus } = await import('../message/message-status');
    await applyMessageStatus(companyId, wamid, status);
  }

  private async syncContacts(channelId: string, companyId: string) {
    try {
      const instance = this.clients.get(channelId);
      if (!instance) return;

      const io = getIO();
      io.to(`company:${companyId}`).emit('wa-unofficial:sync-start', { channelId });
      io.to(`company:${companyId}`).emit('wa-unofficial:sync-complete', { channelId, total: 0 });
      logger.info(`WhatsApp sync done: ${channelId}`);
    } catch (err) {
      logger.error('WhatsApp sync contacts error', err);
      const io = getIO();
      io.to(`company:${companyId}`).emit('wa-unofficial:sync-error', { channelId, error: 'Gagal sync kontak' });
    }
  }

  private toJid(to: string): string {
    if (to.includes('@')) return to;
    return `${to}@s.whatsapp.net`;
  }

  /** Kirim status "sedang mengetik..." (composing) / berhenti (paused) ke lawan chat. */
  async sendPresence(channelId: string, to: string, state: 'composing' | 'paused', altJid?: string | null) {
    const instance = this.clients.get(channelId);
    if (!instance) {
      logger.warn(`sendPresence dilewati: client ${channelId} tidak aktif`);
      return;
    }
    // Chat modern dialamatkan lewat LID; presence tidak dipetakan otomatis oleh
    // Baileys seperti sendMessage, jadi kirim ke LID (bila ada) dan nomor asli.
    const jids = [...new Set([altJid, this.toJid(to)].filter((j): j is string => !!j))];
    try {
      // Tanpa status "available", WhatsApp mengabaikan composing.
      if (state === 'composing') await instance.sock.sendPresenceUpdate('available').catch(() => undefined);
      const results = await Promise.allSettled(jids.map(jid => instance.sock.sendPresenceUpdate(state, jid)));
      results.forEach((r, i) => {
        if (r.status === 'rejected') logger.warn(`sendPresence ${state} gagal ke ${jids[i]}: ${String((r.reason as Error)?.message ?? r.reason)}`);
      });
    } catch (err) {
      logger.warn(`sendPresence error: ${String((err as Error)?.message ?? err)}`);
    }
  }

  async sendTextMessage(channelId: string, to: string, text: string) {
    const instance = this.clients.get(channelId);
    if (!instance) throw new Error('WhatsApp client not initialized');
    const jid = this.toJid(to);
    const sent = await instance.sock.sendMessage(jid, { text });
    return { id: sent?.key?.id || '' };
  }

  /**
   * Kirim gambar. Menerima URL http(s) (mis. media Knowledge Base), data URL,
   * atau base64 mentah (kompatibel dengan pemakaian lama).
   */
  async sendImageMessage(channelId: string, to: string, image: string, caption?: string) {
    const instance = this.clients.get(channelId);
    if (!instance) throw new Error('WhatsApp client not initialized');
    const jid = this.toJid(to);

    let buffer: Buffer;
    let mimetype: string | undefined;
    if (/^https?:\/\//i.test(image)) {
      const res = await axios.get<ArrayBuffer>(image, {
        responseType: 'arraybuffer',
        timeout: 20000,
        maxContentLength: 10 * 1024 * 1024,
      });
      buffer = Buffer.from(res.data);
      const contentType = res.headers['content-type'];
      mimetype = typeof contentType === 'string' ? contentType.split(';')[0] : undefined;
    } else {
      const raw = image.startsWith('data:') ? image.slice(image.indexOf(',') + 1) : image;
      buffer = Buffer.from(raw, 'base64');
    }

    if (!buffer.length) throw new Error('Gambar kosong atau gagal diunduh');
    const sent = await instance.sock.sendMessage(jid, { image: buffer, mimetype, caption });
    return { id: sent?.key?.id || '' };
  }

  async sendDocumentMessage(channelId: string, to: string, documentBase64: string, filename: string, caption?: string) {
    const instance = this.clients.get(channelId);
    if (!instance) throw new Error('WhatsApp client not initialized');
    const jid = this.toJid(to);
    const buffer = Buffer.from(documentBase64, 'base64');
    const sent = await instance.sock.sendMessage(jid, { document: buffer, mimetype: 'application/octet-stream', fileName: filename, caption });
    return { id: sent?.key?.id || '' };
  }

  getStatus(channelId: string): WaConnectionStatus {
    if (this.connecting.has(channelId)) return 'connecting';
    const instance = this.clients.get(channelId);
    if (!instance) return 'disconnected';
    // Jangan pakai sock.ws.isOpen: saat pairing (QR belum di-scan) WebSocket ke
    // server WhatsApp sudah terbuka, jadi statusnya keliru "connected" dan QR
    // langsung hilang. Pakai state dari event connection.update.
    return instance.status;
  }

  /**
   * Logout sungguhan: lepas perangkat dari WhatsApp (hilang dari "Perangkat tertaut"
   * di HP) dan hapus kredensial, sehingga "Hubungkan ulang" wajib scan QR lagi.
   */
  async logout(channelId: string) {
    // Batalkan start/reconnect yang sedang berjalan dan cegah yang baru.
    this.logoutEpoch.set(channelId, (this.logoutEpoch.get(channelId) ?? 0) + 1);
    this.clearReconnect(channelId);
    this.connecting.delete(channelId);
    this.presenceSubscribed.delete(channelId);
    const instance = this.clients.get(channelId);
    if (instance) {
      instance.manualClose = true;
      this.clients.delete(channelId);
      try {
        await Promise.race([instance.sock.logout('Logged out'), new Promise(r => setTimeout(r, 5000))]);
      } catch {
        // Socket belum login / sudah putus: cukup tutup.
      }
      try { instance.sock.end(new Error('Logged out')); } catch {}
    }
    try { rmSync(this.authDir(channelId), { recursive: true, force: true }); } catch {}
    await this.persistSession(channelId, { status: 'disconnected' });
    const channel = await prisma.channel.findUnique({ where: { id: channelId }, select: { companyId: true } });
    if (channel) getIO().to(`company:${channel.companyId}`).emit('wa-unofficial:status', { channelId, status: 'disconnected' });
  }

  /** Hapus sesi device (dipakai saat channel dihapus) termasuk kredensial di disk. */
  async removeSession(channelId: string) {
    this.clearReconnect(channelId);
    this.presenceSubscribed.delete(channelId);
    const instance = this.clients.get(channelId);
    if (instance) {
      instance.manualClose = true;
      try { instance.sock.end(new Error('Session removed')); } catch {}
      this.clients.delete(channelId);
    }
    try { rmSync(this.authDir(channelId), { recursive: true, force: true }); } catch {}
  }
}

export const whatsAppUnofficialService = new WhatsAppUnofficialService();
