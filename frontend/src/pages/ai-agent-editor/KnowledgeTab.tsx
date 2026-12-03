import { useState } from 'react';
import {
  BookOpen, Plus, Trash2, Image, Loader2, Upload, X, Save, Globe, FileText, HelpCircle,
  Package, Folder, Pencil, ChevronLeft, ChevronRight, MessageSquare, Sparkles, AlertTriangle,
} from 'lucide-react';
import MediaTextarea from './MediaTextarea';
import { TEXTAREA_CLS } from './constants';
import InsertMediaModal from './InsertMediaModal';
import { AiMediaTrigger } from '../../types';
import { RichTextEditor, Spinner } from '../../components/ui/index';
import { KB_SOURCES } from './constants';
import { knowledgeKind, KnowledgeKind } from './utils';
import { KbSource } from './types';
import type { AgentEditor } from './useAgentEditor';

type View = KbSource | 'media';
/** Sama dengan MAX_MAIN_DOC_CHARS di backend: di atas batas ini dokumen kembali dipotong per bagian. */
const MAX_DOC_CHARS = 60_000;
const TABS: { id: View; label: string }[] = [...KB_SOURCES, { id: 'media', label: 'Media' }];

const TAB_ICON: Record<string, typeof Globe> = {
  text: FileText,
  web: Globe,
  file: Folder,
  qa: HelpCircle,
  product: Package,
  media: Image,
};

/** Kerangka awal dokumen: satu tempat untuk perilaku dan pengetahuan AI CS. */
const DOC_SKELETON = `## Peran
Kamu adalah CS *[nama bisnis]* bernama [nama CS]. Tugasmu menjawab pertanyaan calon pelanggan dan mengarahkan mereka sampai mendaftar/membeli.

## Gaya bicara
- Ramah, singkat, pakai sapaan "Kak".
- Maksimal 3-4 kalimat per balasan, boleh pakai emoji secukupnya.

## Alur percakapan
1. Tanyakan kebutuhan pelanggan dulu.
2. Jelaskan program yang sesuai, lalu tawarkan pendaftaran.

## Aturan
- Jangan mengarang harga/jadwal di luar dokumen ini.
- Jika pelanggan minta bicara dengan admin, sampaikan admin akan segera membalas.

## Pengetahuan
### Daftar program & harga
...

### Template rincian biaya (kirim persis)
...`;

const INPUT =
  'w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:border-primary/40 focus:outline-none focus:ring-1 focus:ring-primary/20';

/** Tombol di bar atas kartu (kanan), gaya sama dengan tombol "Simpan" pada referensi. */
const BAR_BTN =
  'inline-flex items-center justify-center gap-1.5 rounded-lg px-5 py-2 text-sm font-semibold transition disabled:cursor-not-allowed';
const BAR_BTN_ON = 'bg-primary text-white hover:opacity-90';
const BAR_BTN_OFF = 'bg-primary/10 text-primary/40';

const KIND_META: Record<Exclude<KnowledgeKind, 'doc'>, { icon: typeof Globe; label: string; empty: string; prefix?: string }> = {
  web: { icon: Globe, label: 'Situs web', empty: 'Belum ada situs web yang ditambahkan.' },
  file: { icon: FileText, label: 'File', empty: 'Belum ada file yang ditambahkan.', prefix: '[File] ' },
  qa: { icon: HelpCircle, label: 'Q&A', empty: 'Belum ada Q&A yang ditambahkan.' },
  product: { icon: Package, label: 'Produk', empty: 'Belum ada produk yang ditambahkan.', prefix: '[Produk] ' },
  legacy: { icon: BookOpen, label: 'Knowledge lama (dengan gambar)', empty: '' },
};

export default function KnowledgeTab({ ed }: { ed: AgentEditor }) {
  const [insertOpen, setInsertOpen] = useState(false);
  const {
    isEdit, knowledgeView, setKnowledgeView, kbSource, setKbSource,
    kbTitle, setKbTitle, kbContent, setKbContent, kbEditorKey, setKbEditorKey,
    kbFields, setKbFields, kbFiles, setKbFiles, kbBusy, kbDrag, setKbDrag, addKbFiles, handleAddKnowledge,
    kbDoc, updateKbDoc, kbDocKey, setKbDocKey, kbDocDirty, saveDocMutation,
    loadingKnowledge, displayKnowledge, handleDeleteKnowledge,
    form, set, legacyBehavior, migrateLegacyMutation,
    mbTitle, setMbTitle, mbUrl, setMbUrl, mbCaption, setMbCaption, mbDesc, setMbDesc,
    mbKeywords, setMbKeywords, mbTrigger, setMbTrigger, loadingMedia, displayMedia,
    addMediaMutation, handleAddMedia, handleDeleteMedia,
  } = ed;

  const view: View = knowledgeView === 'media' ? 'media' : kbSource;
  const selectView = (v: View) => {
    if (v === 'media') { setKnowledgeView('media'); return; }
    setKnowledgeView('knowledge');
    setKbSource(v);
  };

  const entries = displayKnowledge.map((k, index) => ({ ...k, index, kind: knowledgeKind(k) }));
  const ofKind = (kind: KnowledgeKind) => entries.filter(e => e.kind === kind);
  const legacyWithMedia = entries.filter(e => e.kind === 'legacy' && e.media.length > 0);

  const appendLines = (base: string, urls: string[]) =>
    base.trimEnd() ? `${base.trimEnd()}\n${urls.join('\n')}` : urls.join('\n');

  /** Daftar knowledge per jenis (Situs web, File, Q&A, Produk). */
  const EntryList = ({ kind }: { kind: Exclude<KnowledgeKind, 'doc'> }) => {
    const meta = KIND_META[kind];
    const items = kind === 'legacy' ? legacyWithMedia : ofKind(kind);
    if (kind === 'legacy' && !items.length) return null;
    const Icon = meta.icon;
    return (
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h3 className="mb-3 text-sm font-semibold text-gray-900">
          {meta.label} {items.length > 0 && <span className="font-normal text-gray-400">({items.length})</span>}
        </h3>
        {isEdit && loadingKnowledge ? (
          <div className="flex justify-center py-6"><Spinner className="h-5 w-5 text-primary" /></div>
        ) : items.length === 0 ? (
          <p className="py-4 text-center text-sm text-gray-400">{meta.empty}</p>
        ) : (
          <ul className="space-y-2">
            {items.map(k => (
              <li key={k.id ?? `pending-${k.index}`} className="flex items-start gap-3 rounded-lg border border-gray-100 bg-gray-50/60 p-3">
                <Icon className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-gray-900">
                    {meta.prefix ? k.title.replace(meta.prefix, '') : k.title}
                  </p>
                  <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-xs text-gray-500">{k.content}</p>
                  {k.media.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {k.media.map(m => (
                        <img key={m.id} src={m.publicUrl} alt={m.altText || m.filename} className="h-12 w-12 rounded border border-gray-200 object-cover" />
                      ))}
                    </div>
                  )}
                </div>
                <button
                  onClick={() => handleDeleteKnowledge(k.id, k.index, k.title)}
                  className="flex-shrink-0 text-gray-300 transition hover:text-danger"
                  title="Hapus"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  };

  const insertButton = (
    <button
      type="button"
      onClick={() => setInsertOpen(true)}
      title="Sisipkan media dan file"
      className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-gray-600 transition hover:bg-gray-100 hover:text-gray-900"
    >
      <Image className="h-5 w-5" /> Sisipkan media dan file
    </button>
  );

  return (
    <div className="space-y-4">
      {/* Sub-tab: ikon + label, garis bawah pada tab aktif */}
      <div className="flex flex-wrap gap-2 border-b border-gray-200">
        {TABS.map(t => {
          const Icon = TAB_ICON[t.id] ?? FileText;
          const active = view === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => selectView(t.id)}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium transition ${
                active ? 'border-primary text-primary' : 'border-transparent text-gray-600 hover:text-gray-900'
              }`}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Teks: bar dokumen + editor besar */}
      {view === 'text' && (
        <>
          {isEdit && legacyBehavior && (
            <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center">
              <AlertTriangle className="h-5 w-5 flex-shrink-0 text-amber-500" />
              <div className="min-w-0 flex-1 text-sm text-amber-800">
                <p className="font-semibold">Agent ini masih punya instruksi lama dari System Prompt / Perilaku AI</p>
                <p className="mt-0.5 text-xs">
                  Instruksi itu masih dipakai AI. Pindahkan ke dokumen di bawah supaya semua instruksi ada di satu tempat.
                </p>
              </div>
              <button
                type="button"
                onClick={() => migrateLegacyMutation.mutate()}
                disabled={migrateLegacyMutation.isPending || saveDocMutation.isPending}
                className={`${BAR_BTN} ${BAR_BTN_ON} flex-shrink-0 disabled:opacity-50`}
              >
                {migrateLegacyMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Pindahkan ke dokumen
              </button>
            </div>
          )}

          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            {/* Bar dokumen: tambah, tab "Default", panah, Simpan */}
            <div className="flex items-stretch border-b border-gray-200">
              <button
                type="button"
                disabled
                title="Tambah dokumen"
                className="flex w-12 items-center justify-center text-gray-500 disabled:cursor-not-allowed"
              >
                <Plus className="h-5 w-5" />
              </button>
              <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
                <span className="inline-flex items-center gap-2 bg-primary px-5 py-3 text-sm font-semibold text-white">
                  Default <Pencil className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="flex items-center gap-1 border-l border-gray-200 px-3 text-gray-400">
                <ChevronLeft className="h-4 w-4" />
                <ChevronRight className="h-4 w-4" />
              </div>
              <div className="flex items-center px-2">
                {isEdit && (
                  <button
                    type="button"
                    onClick={() => saveDocMutation.mutate()}
                    disabled={!kbDocDirty || saveDocMutation.isPending}
                    className={`${BAR_BTN} ${kbDocDirty ? BAR_BTN_ON : BAR_BTN_OFF}`}
                  >
                    {saveDocMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    Simpan
                  </button>
                )}
              </div>
            </div>

            {/* Editor */}
            <div className="p-3">
              <div className="mb-2 rounded-lg bg-primary/5 px-3 py-2 text-xs text-gray-600">
                Tulis <b>semua</b> instruksi AI CS di sini: peran, gaya bicara, alur, aturan, dan pengetahuan (harga, jadwal, template).
                Dokumen ini dibaca AI secara utuh setiap kali membalas.
              </div>
              <div className="mb-2 flex items-center justify-between gap-3 border-b border-gray-100 pb-2">
                <div className="flex items-center gap-1">
                  {insertButton}
                  {!kbDoc.trim() && (
                    <button
                      type="button"
                      onClick={() => { updateKbDoc(DOC_SKELETON); setKbDocKey(k => k + 1); }}
                      className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-primary transition hover:bg-primary/5"
                    >
                      <Sparkles className="h-4 w-4" /> Pakai kerangka instruksi CS
                    </button>
                  )}
                </div>
                <p className="hidden text-xs text-gray-400 sm:block">
                  Tempel URL gambar agar AI bisa mengirim gambarnya ke chat.
                </p>
              </div>
              <RichTextEditor
                key={kbDocKey}
                value={kbDoc}
                onChange={updateKbDoc}
                variant="notion"
                placeholder="Tulis instruksi dan pengetahuan AI CS di sini, atau tempel dari Notion / Google Docs…"
                className="!rounded-none !border-0 !ring-0 [&_.tiptap-content]:min-h-[520px]"
              />
              <div className="mt-2 flex items-center justify-between text-xs text-gray-400">
                <span>
                  {!isEdit
                    ? 'Akan disimpan bersama agent saat klik Buat Agent.'
                    : kbDocDirty ? 'Ada perubahan yang belum disimpan.' : 'Semua perubahan tersimpan.'}
                </span>
                <span className={kbDoc.length > MAX_DOC_CHARS ? 'text-amber-600' : ''}>
                  {kbDoc.length.toLocaleString('id-ID')} karakter
                  {kbDoc.length > MAX_DOC_CHARS && ' · terlalu panjang, AI hanya membaca bagian yang relevan'}
                </span>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-5">
            <h3 className="mb-1 inline-flex items-center gap-2 text-sm font-semibold text-gray-900">
              <MessageSquare className="h-4 w-4 text-primary" /> Pesan sambutan
            </h3>
            <p className="mb-3 text-xs text-gray-500">
              Dikirim otomatis satu kali saat pelanggan pertama kali chat. Disimpan dengan tombol <b>Simpan</b> di bawah halaman.
            </p>
            <MediaTextarea
              value={form.welcomeMessage}
              onChange={v => set('welcomeMessage', v)}
              rows={3}
              placeholder="Contoh: Halo! 👋 Selamat datang di [Business Name]. Ada yang bisa kami bantu?"
              className={TEXTAREA_CLS}
            />
          </section>
          <EntryList kind="legacy" />
        </>
      )}

      {/* Situs web / File / Q&A / Produk */}
      {(view === 'web' || view === 'file' || view === 'qa' || view === 'product') && (
        <>
          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            {/* Bar atas: judul jenis + tombol Tambah (posisi sama dengan Simpan) */}
            <div className="flex items-center justify-between gap-3 border-b border-gray-200 py-2 pl-4 pr-2">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-gray-900">
                {(() => { const I = TAB_ICON[view]; return <I className="h-4 w-4 text-primary" />; })()}
                {TABS.find(t => t.id === view)?.label}
              </span>
              <button onClick={handleAddKnowledge} disabled={kbBusy} className={`${BAR_BTN} ${BAR_BTN_ON} disabled:opacity-50`}>
                {kbBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Tambah
              </button>
            </div>

            <div className="space-y-3 p-4">
              {view !== 'file' && (
                <input
                  value={kbTitle}
                  onChange={e => setKbTitle(e.target.value)}
                  placeholder={{ web: 'Judul (opsional, default: URL)', qa: 'Pertanyaan (mis. Berapa lama pengiriman?)', product: 'Nama produk' }[view]}
                  className={INPUT}
                />
              )}

              {view === 'web' && (
                <input
                  value={kbFields.url}
                  onChange={e => setKbFields(f => ({ ...f, url: e.target.value }))}
                  placeholder="https://contoh.com/halaman"
                  className={INPUT}
                />
              )}

              {view === 'qa' && (
                <textarea
                  value={kbFields.answer}
                  onChange={e => setKbFields(f => ({ ...f, answer: e.target.value }))}
                  placeholder="Jawaban"
                  rows={6}
                  className={INPUT}
                />
              )}

              {view === 'product' && (
                <>
                  <input
                    value={kbFields.price}
                    onChange={e => setKbFields(f => ({ ...f, price: e.target.value }))}
                    placeholder="Harga (mis. Rp150.000)"
                    className={INPUT}
                  />
                  <div className="rounded-xl border border-gray-200 p-3">
                    <div className="mb-2 border-b border-gray-100 pb-2">{insertButton}</div>
                    <RichTextEditor key={kbEditorKey} value={kbContent} onChange={setKbContent} placeholder="Deskripsi produk..." />
                  </div>
                </>
              )}

              {view === 'file' && (
                <div className="space-y-2">
                  <label
                    onDragOver={e => { e.preventDefault(); setKbDrag(true); }}
                    onDragLeave={() => setKbDrag(false)}
                    onDrop={e => { e.preventDefault(); setKbDrag(false); addKbFiles(e.dataTransfer.files); }}
                    className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-14 text-center transition ${
                      kbDrag ? 'border-primary bg-primary/5' : 'border-gray-300 bg-gray-50/60 hover:bg-gray-50'
                    }`}
                  >
                    <Upload className="h-6 w-6 text-gray-400" />
                    <span className="text-sm text-gray-600">Seret &amp; lepas file Anda di sini atau klik untuk memilih file</span>
                    <input type="file" accept=".pdf,application/pdf" multiple className="hidden"
                      onChange={e => { addKbFiles(e.target.files); e.target.value = ''; }} />
                  </label>
                  <p className="text-xs text-gray-500">Jenis file yang didukung: .pdf</p>
                  <p className="text-xs text-gray-500">Jika Anda mengunggah PDF, pastikan teksnya dapat di-highlight</p>
                  <div className="text-xs text-gray-700">
                    <span className="font-medium">Akan ditambahkan:</span>{' '}
                    {kbFiles.length === 0 ? '-' : (
                      <span className="inline-flex flex-wrap gap-1.5 align-middle">
                        {kbFiles.map((f, i) => (
                          <span key={f.name + i} className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-0.5">
                            {f.name}
                            <button type="button" onClick={() => setKbFiles(p => p.filter((_, idx) => idx !== i))}>
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {!isEdit && (
                <p className="text-xs text-gray-400">Akan disimpan bersama agent saat klik Buat Agent.</p>
              )}
            </div>
          </section>
          <EntryList kind={view} />
        </>
      )}

      {/* Media: gambar dengan trigger kata kunci / AI */}
      {view === 'media' && (
        <>
          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            <div className="flex items-center justify-between gap-3 border-b border-gray-200 py-2 pl-4 pr-2">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-gray-900">
                <Image className="h-4 w-4 text-primary" /> Tambah Media / Gambar
              </span>
              <button
                onClick={handleAddMedia}
                disabled={addMediaMutation.isPending}
                className={`${BAR_BTN} ${BAR_BTN_ON} disabled:opacity-50`}
              >
                {addMediaMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Tambah media
              </button>
            </div>
            <div className="p-4">
              <p className="mb-4 text-xs text-gray-500">
                Pilih trigger <b>KEYWORD</b> agar gambar dikirim otomatis saat kata kunci muncul di pesan, atau <b>AI</b> agar AI memutuskan sendiri kapan mengirimnya.
              </p>
              <div className="space-y-3">
                <input value={mbTitle} onChange={e => setMbTitle(e.target.value)} placeholder="Judul (mis. Voucher Diskon 50%)" className={INPUT} />
                <input value={mbUrl} onChange={e => setMbUrl(e.target.value)} placeholder="URL gambar (mis. https://contoh.com/voucher.jpg)" className={`${INPUT} font-mono`} />
                <input value={mbCaption} onChange={e => setMbCaption(e.target.value)} placeholder="Caption (opsional)" className={INPUT} />
                <input value={mbDesc} onChange={e => setMbDesc(e.target.value)} placeholder="Deskripsi untuk AI (dipakai saat trigger = AI)" className={INPUT} />
                <input value={mbKeywords} onChange={e => setMbKeywords(e.target.value)} placeholder="Kata kunci (pisahkan koma, hanya trigger KEYWORD)" className={INPUT} />
                <div className="flex items-center gap-2">
                  <label className="text-sm text-gray-700">Trigger</label>
                  <select value={mbTrigger} onChange={e => setMbTrigger(e.target.value as AiMediaTrigger)} className={`${INPUT} w-auto`}>
                    <option value="KEYWORD">KEYWORD — otomatis saat kata kunci cocok</option>
                    <option value="AI">AI — AI memutuskan sendiri</option>
                  </select>
                </div>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-5">
            <h3 className="mb-3 text-sm font-semibold text-gray-900">
              Media {displayMedia.length > 0 && <span className="font-normal text-gray-400">({displayMedia.length})</span>}
            </h3>
            {isEdit && loadingMedia ? (
              <div className="flex justify-center py-6"><Spinner className="h-5 w-5 text-primary" /></div>
            ) : displayMedia.length === 0 ? (
              <p className="py-4 text-center text-sm text-gray-400">Belum ada media untuk agent ini.</p>
            ) : (
              <ul className="space-y-2">
                {displayMedia.map((m, index) => (
                  <li key={m.id ?? `pending-${index}`} className="flex items-start gap-3 rounded-lg border border-gray-100 bg-gray-50/60 p-3">
                    <img src={m.mediaUrl} alt={m.title} className="h-14 w-14 flex-shrink-0 rounded-lg border border-gray-200 object-cover" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-gray-900">{m.title}</p>
                      <p className="mt-0.5 truncate text-xs text-gray-500">{m.mediaUrl}</p>
                      {m.caption && <p className="mt-0.5 text-xs text-gray-500">{m.caption}</p>}
                      <span className={`mt-1 inline-block rounded border px-2 py-0.5 text-[10px] ${m.trigger === 'AI' ? 'border-primary/20 bg-primary/5 text-primary' : 'border-gray-200 bg-gray-50 text-gray-400'}`}>
                        {m.trigger}
                      </span>
                    </div>
                    <button onClick={() => handleDeleteMedia(m.id, index, m.title)} className="flex-shrink-0 text-gray-300 transition hover:text-danger" title="Hapus">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {insertOpen && (
        <InsertMediaModal
          onClose={() => setInsertOpen(false)}
          onInsert={urls => {
            // Editor menyimpan teks polos: sisipkan URL di baris baru lalu render ulang editornya.
            if (view === 'product') {
              setKbContent(appendLines(kbContent, urls));
              setKbEditorKey(k => k + 1);
            } else {
              updateKbDoc(appendLines(kbDoc, urls));
              setKbDocKey(k => k + 1);
            }
          }}
        />
      )}
    </div>
  );
}