import { ReactNode, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X, Loader2, Plus, Trash2, Bot, ListChecks, History, FlaskConical, ExternalLink } from 'lucide-react';
import toast from 'react-hot-toast';
import { aiAgentService, channelService, CommentLogItem, CommentTestResult } from '../services/index';
import { Channel } from '../types';

type MatchMode = 'word' | 'contains' | 'exact';
type SendTo = 'both' | 'dm' | 'comment';

interface Rule {
  id: string;
  name: string;
  keywords: string[];
  matchMode: MatchMode;
  posts: string[];
  sendTo: SendTo;
  replyMode: 'text' | 'ai';
  aiInstruction: string;
  dmMessage: string;
  publicReply: string;
  isActive: boolean;
}

interface AiConfig {
  enabled: boolean;
  agentId: string | null;
  sendTo: 'comment' | 'dm';
  instruction: string;
  posts: string[];
  skipReplies: boolean;
  maxPerHour: number;
}

interface Props {
  channel: Channel;
  onClose: () => void;
}

const newRule = (n: number): Rule => ({
  id: `rule-${Date.now()}`,
  name: `Aturan ${n}`,
  keywords: ['mau'],
  matchMode: 'word',
  posts: [],
  sendTo: 'both',
  replyMode: 'text',
  aiInstruction: '',
  dmMessage: 'Halo {nama}! Terima kasih sudah komentar 🙏 Ini info lengkapnya ya kak...',
  publicReply: 'Sudah kami kirim via DM ya kak 🙏',
  isActive: true,
});

/** Aturan yang disimpan sebelum ada pilihan "Kirim ke" dan "Isi balasan". */
const upgradeRule = (r: Partial<Rule> & { id: string }): Rule => ({
  ...newRule(1),
  ...r,
  sendTo: r.sendTo ?? (r.publicReply?.trim() ? 'both' : 'dm'),
  replyMode: r.replyMode ?? 'text',
  aiInstruction: r.aiInstruction ?? '',
});

const DEFAULT_AI: AiConfig = { enabled: false, agentId: null, sendTo: 'comment', instruction: '', posts: [], skipReplies: true, maxPerHour: 30 };

const splitList = (v: string) => v.split(/[,\n]/).map(x => x.trim()).filter(Boolean);

const INPUT = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary';
const POST_PLACEHOLDER = 'Kosongkan = semua post. Atau tempel link post, satu per baris';

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-gray-600">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-gray-500">{hint}</span>}
    </label>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <div>
      <span className="mb-1 block text-xs font-medium text-gray-600">{label}</span>
      <div role="group" aria-label={label} className="flex rounded-lg border border-gray-200 p-0.5">
        {options.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
            className={`flex-1 rounded-md px-2 py-1.5 text-xs transition ${value === v ? 'bg-primary/10 font-semibold text-primary' : 'text-gray-600 hover:text-gray-900'}`}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 flex-shrink-0 rounded-full transition ${checked ? 'bg-primary' : 'bg-gray-300'}`}>
      <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-4' : ''}`} />
    </button>
  );
}

/** Pengaturan balasan komentar untuk kanal Instagram (disimpan di channel.metadata.commentToDm). */
export default function CommentReplyModal({ channel, onClose }: Props) {
  const saved = (channel.metadata?.commentToDm ?? {}) as { enabled?: boolean; rules?: Rule[]; ai?: Partial<AiConfig> };
  const [tab, setTab] = useState<'rules' | 'ai' | 'history'>('rules');
  const [enabled, setEnabled] = useState(saved.enabled !== false);
  // Belum pernah diatur = mulai dengan satu contoh aturan; sengaja dikosongkan = tetap kosong.
  const [rules, setRules] = useState<Rule[]>(() => (saved.rules ? saved.rules.map(upgradeRule) : [newRule(1)]));
  const [ai, setAi] = useState<AiConfig>({ ...DEFAULT_AI, ...saved.ai });
  // Teks mentah supaya koma dan baris baru bisa diketik dengan bebas.
  const [kwText, setKwText] = useState<Record<string, string>>(() => Object.fromEntries(rules.map(r => [r.id, r.keywords.join(', ')])));
  const [postText, setPostText] = useState<Record<string, string>>(() => Object.fromEntries(rules.map(r => [r.id, r.posts.join('\n')])));
  const [aiPosts, setAiPosts] = useState(ai.posts.join('\n'));
  const { data: agents = [] } = useQuery({ queryKey: ['ai-agents'], queryFn: aiAgentService.list });
  const qc = useQueryClient();

  const update = (id: string, patch: Partial<Rule>) => setRules(rs => rs.map(r => (r.id === id ? { ...r, ...patch } : r)));
  const patchAi = (patch: Partial<AiConfig>) => setAi(a => ({ ...a, ...patch }));

  const buildConfig = () => ({
    enabled,
    rules: rules.map(r => ({ ...r, keywords: splitList(kwText[r.id] ?? '').map(k => k.toLowerCase()), posts: splitList(postText[r.id] ?? '') })),
    ai: { ...ai, posts: splitList(aiPosts), maxPerHour: Math.min(500, Math.max(1, Math.round(ai.maxPerHour) || 30)) },
  });

  const save = useMutation({
    mutationFn: async () => {
      const config = buildConfig();
      for (const r of config.rules.filter(x => x.isActive)) {
        if (!r.keywords.length) throw new Error(`"${r.name}": isi kata kunci`);
        if (r.replyMode === 'text' && r.sendTo !== 'comment' && !r.dmMessage.trim()) throw new Error(`"${r.name}": isi pesan DM`);
        if (r.sendTo !== 'dm' && (r.replyMode === 'text' || r.sendTo === 'both') && !r.publicReply.trim()) throw new Error(`"${r.name}": isi balasan di komentar`);
      }
      return channelService.update(channel.id, { metadata: { commentToDm: config } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['channels'] });
      toast.success('Balasan komentar disimpan');
      onClose();
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || err?.message || 'Gagal menyimpan'),
  });

  const usesAi = ai.enabled || rules.some(r => r.isActive && r.replyMode === 'ai');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <div className="absolute inset-0 bg-black/40" />
      <div role="dialog" aria-modal="true" aria-label="Balasan Komentar" className="relative flex max-h-[92vh] w-full max-w-2xl flex-col rounded-xl bg-white shadow-xl animate-slide-up">
        <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-4 sm:px-6 sm:pt-5">
          <div className="min-w-0">
            <h3 className="text-lg font-semibold text-gray-900">Balasan Komentar</h3>
            <p className="text-xs text-gray-500">{channel.name}. Aturan dicek dulu, sisanya bisa dibalas AI.</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-2 text-xs font-medium text-gray-600">
              {enabled ? 'Aktif' : 'Nonaktif'}
              <Switch checked={enabled} onChange={setEnabled} label="Aktifkan balasan komentar" />
            </span>
            <button onClick={onClose} aria-label="Tutup" className="rounded-md p-1 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
          </div>
        </div>

        <div role="tablist" className="flex flex-shrink-0 border-b border-gray-200 px-2 sm:gap-1 sm:px-6">
          {([['rules', 'Aturan', ListChecks], ['ai', 'Balas dengan AI', Bot], ['history', 'Riwayat', History]] as const).map(([id, label, Icon]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2.5 sm:px-3 text-sm transition ${tab === id ? 'border-primary font-semibold text-primary' : 'border-transparent text-gray-600 hover:text-gray-900'}`}>
              <Icon className="hidden h-4 w-4 sm:block" />{label}
              {id === 'ai' && ai.enabled && <span className="h-1.5 w-1.5 rounded-full bg-green-500" title="Aktif" />}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto scrollbar-thin px-4 py-4 sm:px-6">
          {usesAi && tab !== 'history' && channel.metadata?.aiEnabled === false && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">AI sedang dimatikan di kanal ini, jadi balasan AI tidak akan berjalan. Aktifkan lagi AI di pengaturan kanal.</p>
          )}

          {tab === 'rules' && (
            <>
              {rules.length > 1 && <p className="text-xs text-gray-500">Aturan dicek dari atas; yang pertama cocok yang dipakai.</p>}
              {!rules.length && <p className="rounded-lg border border-dashed border-gray-200 px-4 py-6 text-center text-sm text-gray-500">Belum ada aturan.</p>}
              {rules.map(r => {
                const isAi = r.replyMode === 'ai';
                return (
                  <div key={r.id} className={`space-y-3 rounded-xl border border-gray-200 p-3 sm:p-4 ${r.isActive ? '' : 'bg-gray-50'}`}>
                    <div className="flex items-center gap-2">
                      <input aria-label="Nama aturan" className={`${INPUT} font-medium`} value={r.name} onChange={e => update(r.id, { name: e.target.value })} />
                      <Switch checked={r.isActive} onChange={v => update(r.id, { isActive: v })} label={`Aktifkan ${r.name}`} />
                      <button type="button" onClick={() => setRules(rs => rs.filter(x => x.id !== r.id))} aria-label={`Hapus ${r.name}`} className="rounded-md p-2 text-gray-400 hover:bg-red-50 hover:text-red-500">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="sm:col-span-2">
                        <Field label="Kata kunci (pisahkan dengan koma)">
                          <input className={INPUT} placeholder="mau, harga, info" value={kwText[r.id] ?? ''} onChange={e => setKwText(t => ({ ...t, [r.id]: e.target.value }))} />
                        </Field>
                      </div>
                      <Field label="Cocokkan">
                        <select className={INPUT} value={r.matchMode} onChange={e => update(r.id, { matchMode: e.target.value as MatchMode })}>
                          <option value="word">Per kata (disarankan)</option>
                          <option value="contains">Mengandung</option>
                          <option value="exact">Persis sama</option>
                        </select>
                      </Field>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Choice label="Kirim ke" value={r.sendTo} onChange={v => update(r.id, { sendTo: v })}
                        options={[['both', 'DM + komentar'], ['dm', 'DM saja'], ['comment', 'Komentar saja']] as const} />
                      <Choice label="Isi balasan" value={r.replyMode} onChange={v => update(r.id, { replyMode: v })}
                        options={[['text', 'Teks tetap'], ['ai', 'Ditulis AI']] as const} />
                    </div>
                    {isAi && (
                      <Field label={`Arahan untuk AI (${r.sendTo === 'comment' ? 'balasan komentar' : 'pesan DM'})`} hint="Memakai AI Agent yang dipilih di tab Balas dengan AI.">
                        <textarea className={INPUT} rows={2} value={r.aiInstruction} placeholder="Contoh: jelaskan singkat kelas offline Cianjur, lalu tanya kapan mau datang" onChange={e => update(r.id, { aiInstruction: e.target.value })} />
                      </Field>
                    )}
                    {r.sendTo !== 'comment' && (
                      <Field label={isAi ? 'Pesan DM cadangan bila AI tidak menjawab (opsional)' : 'Pesan DM'}
                        hint="Pakai {nama} atau {username}. Kirim teks saja; Instagram bisa menolak tombol/lampiran untuk yang belum follow.">
                        <textarea className={INPUT} rows={3} value={r.dmMessage} onChange={e => update(r.id, { dmMessage: e.target.value })} />
                      </Field>
                    )}
                    {r.sendTo !== 'dm' && (
                      <Field label={isAi && r.sendTo === 'comment' ? 'Balasan cadangan bila AI tidak menjawab (opsional)' : 'Balasan di komentar'}>
                        <input className={INPUT} value={r.publicReply} onChange={e => update(r.id, { publicReply: e.target.value })} />
                      </Field>
                    )}
                    <Field label="Hanya untuk post tertentu (opsional)">
                      <textarea className={INPUT} rows={2} placeholder={POST_PLACEHOLDER} value={postText[r.id] ?? ''} onChange={e => setPostText(t => ({ ...t, [r.id]: e.target.value }))} />
                    </Field>
                  </div>
                );
              })}
              <button type="button" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary"
                onClick={() => { const r = newRule(rules.length + 1); setRules(rs => [...rs, r]); setKwText(t => ({ ...t, [r.id]: r.keywords.join(', ') })); }}>
                <Plus className="h-4 w-4" /> Tambah aturan
              </button>
              <p className="text-xs text-gray-500">Batas Instagram: 1 DM per komentar, maksimal 7 hari setelah komentar dibuat. Percakapan lanjut di Inbox setelah orangnya membalas DM.</p>
            </>
          )}

          {tab === 'ai' && (
            <>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 p-3 sm:p-4">
                <div>
                  <p className="text-sm font-medium text-gray-900">Balas komentar lain dengan AI</p>
                  <p className="text-xs text-gray-500">Untuk komentar yang tidak cocok dengan aturan mana pun.</p>
                </div>
                <Switch checked={ai.enabled} onChange={v => patchAi({ enabled: v })} label="Balas komentar lain dengan AI" />
              </div>
              <Field label="AI Agent">
                <select className={INPUT} value={ai.agentId ?? ''} onChange={e => patchAi({ agentId: e.target.value || null })}>
                  <option value="">Ikuti AI Agent kanal ini</option>
                  {agents.map(a => <option key={a.id} value={a.id}>{a.name}{a.isActive ? '' : ' (nonaktif)'}</option>)}
                </select>
              </Field>
              <Choice label="Balas lewat" value={ai.sendTo} onChange={v => patchAi({ sendTo: v })} options={[['comment', 'Komentar (disarankan)'], ['dm', 'DM']] as const} />
              <Field label="Arahan khusus (opsional)" hint="AI menjawab dari pengetahuan agent, 1-2 kalimat. Kalau tidak yakin, komentar dilewati.">
                <textarea className={INPUT} rows={3} value={ai.instruction} onChange={e => patchAi({ instruction: e.target.value })} placeholder="Contoh: jangan sebut harga di komentar, ajak lanjut lewat DM" />
              </Field>
              <Field label="Hanya untuk post tertentu (opsional)">
                <textarea className={INPUT} rows={2} placeholder={POST_PLACEHOLDER} value={aiPosts} onChange={e => setAiPosts(e.target.value)} />
              </Field>
              <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
                <Field label="Maksimal balasan AI per jam" hint="Pengaman biaya token saat post ramai.">
                  <input type="number" min={1} max={500} className={INPUT} value={ai.maxPerHour || ''} onChange={e => patchAi({ maxPerHour: Number(e.target.value) })} />
                </Field>
                <label className="flex cursor-pointer items-start gap-2 text-sm text-gray-700 sm:pt-6">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={ai.skipReplies} onChange={e => patchAi({ skipReplies: e.target.checked })} />
                  Lewati balasan antar pengguna
                </label>
              </div>
              <p className="text-xs text-gray-500">
                Komentar yang hanya emoji atau tag teman selalu dilewati. Keluhan tidak dijawab AI, tetapi ditandai "Perlu admin" di tab Riwayat.
                AI hanya mengetahui isi caption untuk post yang diterbitkan lewat Malesin.
              </p>
            </>
          )}

          {tab === 'history' && <HistoryList channelId={channel.id} />}
          {tab !== 'history' && <TryBox channelId={channel.id} getConfig={buildConfig} />}
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-200 px-4 py-3 sm:px-6">
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-50">Batal</button>
          <button onClick={() => save.mutate()} disabled={save.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Simpan
          </button>
        </div>
      </div>
    </div>
  );
}

/** Coba pengaturan di layar (belum disimpan pun bisa) tanpa mengirim ke Instagram. */
function TryBox({ channelId, getConfig }: { channelId: string; getConfig: () => unknown }) {
  const [text, setText] = useState('');
  const [postUrl, setPostUrl] = useState('');
  const test = useMutation({
    mutationFn: () => channelService.testCommentReply(channelId, { config: getConfig(), text, postUrl: postUrl.trim() || undefined }),
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal mencoba balasan'),
  });
  return (
    <div className="space-y-2 rounded-xl bg-gray-50 p-3 sm:p-4">
      <p className="flex items-center gap-1.5 text-sm font-medium text-gray-800"><FlaskConical className="h-4 w-4 text-primary" />Coba dulu</p>
      <form className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]" onSubmit={e => { e.preventDefault(); if (text.trim()) test.mutate(); }}>
        <input aria-label="Contoh komentar" className={`${INPUT} bg-white`} placeholder="Contoh komentar: ini di Cianjur ada kak?" value={text} onChange={e => setText(e.target.value)} />
        <button disabled={!text.trim() || test.isPending} className="inline-flex items-center justify-center gap-2 rounded-lg border border-primary px-4 py-2 text-sm font-medium text-primary disabled:opacity-50 sm:row-span-2 sm:self-start">
          {test.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Coba
        </button>
        <input aria-label="Link post" className={`${INPUT} bg-white`} placeholder="Link post (perlu diisi kalau aturan dibatasi ke post tertentu)" value={postUrl} onChange={e => setPostUrl(e.target.value)} />
      </form>
      {test.data && !test.isPending && <TestResult r={test.data} />}
      <p className="text-[11px] text-gray-500">Tidak ada yang dikirim ke Instagram. Balasan AI memakai token.</p>
    </div>
  );
}

function TestResult({ r }: { r: CommentTestResult }) {
  const by = r.by === 'rule' ? `Aturan "${r.ruleName}"` : 'AI';
  const title = r.result === 'none' ? 'Tidak dibalas: tidak ada aturan yang cocok, dan AI tidak menangani komentar ini.'
    : r.result === 'needs_admin' ? `Tidak dibalas, ditandai "Perlu admin": ${r.reason}.`
      : r.result === 'skipped' ? `Dilewati: ${r.reason}.` : `Dibalas oleh ${by}`;
  return (
    <div role="status" className="space-y-1.5 rounded-lg border border-gray-200 bg-white p-3 text-sm">
      <p className={r.result === 'reply' ? 'font-medium text-green-700' : 'text-gray-700'}>{title}</p>
      {r.dm && <p className="whitespace-pre-wrap text-gray-800"><b className="text-xs text-gray-500">DM: </b>{r.dm}</p>}
      {r.publicReply && <p className="whitespace-pre-wrap text-gray-800"><b className="text-xs text-gray-500">Komentar: </b>{r.publicReply}</p>}
    </div>
  );
}

const STATUS: Record<CommentLogItem['status'], [string, string]> = {
  sent: ['Dibalas', 'bg-green-50 text-green-700'],
  needs_admin: ['Perlu admin', 'bg-amber-50 text-amber-800'],
  skipped: ['Dilewati', 'bg-gray-100 text-gray-600'],
  failed: ['Gagal', 'bg-red-50 text-red-700'],
};

function HistoryList({ channelId }: { channelId: string }) {
  const [adminOnly, setAdminOnly] = useState(false);
  const { data = [], isLoading, isError } = useQuery({ queryKey: ['comment-history', channelId], queryFn: () => channelService.commentHistory(channelId), staleTime: 0 });
  if (isLoading) return <Loader2 className="mx-auto my-8 h-5 w-5 animate-spin text-primary" />;
  if (isError) return <p className="py-6 text-center text-sm text-red-600">Riwayat gagal dimuat. Coba buka lagi.</p>;
  const rows = adminOnly ? data.filter(x => x.status === 'needs_admin') : data;
  return (
    <>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" className="h-4 w-4 accent-primary" checked={adminOnly} onChange={e => setAdminOnly(e.target.checked)} />Hanya yang perlu admin
      </label>
      {!rows.length ? <p className="py-6 text-center text-sm text-gray-500">{adminOnly ? 'Tidak ada komentar yang perlu ditangani.' : 'Belum ada komentar yang diproses.'}</p> : (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
          {rows.map(x => (
            <li key={x.id} className="space-y-1 px-3 py-3 text-sm sm:px-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <span className={`rounded-full px-2 py-0.5 font-medium ${STATUS[x.status]?.[1] ?? ''}`}>{STATUS[x.status]?.[0] ?? x.status}</span>
                <span className="font-medium text-gray-700">{x.username ? `@${x.username.replace(/^@/, '')}` : 'Pengguna Instagram'}</span>
                <span>{x.by === 'ai' ? 'AI' : x.ruleName}</span>
                <span>{new Date(x.at).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                {/^https:\/\//.test(x.permalink) && (
                  <a href={x.permalink} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-primary hover:underline">Buka post<ExternalLink className="h-3 w-3" /></a>
                )}
              </div>
              <p className="break-words text-gray-900">{x.text}</p>
              {x.reply && <p className="break-words border-l-2 border-primary/30 pl-2 text-gray-600">{x.reply}</p>}
              {x.reason && <p className="break-words text-xs text-gray-500">{x.reason}</p>}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-gray-500">Menampilkan 50 komentar terakhir yang diproses.</p>
    </>
  );
}
