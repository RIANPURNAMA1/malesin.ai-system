import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { EditorContent, useEditor, BubbleMenu, type Editor } from '@tiptap/react';
import { markInputRule, type ChainedCommands } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import Strike from '@tiptap/extension-strike';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import {
  Bold as BoldIcon, Italic as ItalicIcon, Strikethrough, Heading2, Heading3, List, ListOrdered,
  Quote, Undo2, Redo2, Type, Minus, Code, Table as TableIcon, Trash2, type LucideIcon,
} from 'lucide-react';
import { textToHtml, docToText } from './richTextFormat';

interface RichTextEditorProps {
  /**
   * Teks bergaya WhatsApp (*tebal*, _miring_, ## judul, - butir; lihat richTextFormat).
   * Nilai ini hanya dipakai sebagai isi awal saat editor dipasang; setelah itu
   * perubahan dikirim lewat onChange. Untuk mereset isi dari luar, ubah `key`.
   */
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  /**
   * "notion": tanpa toolbar, format lewat menu saat teks diblok dan perintah "/".
   * "whatsapp": hanya format yang dikenali WhatsApp (tanpa judul).
   */
  variant?: 'default' | 'notion' | 'whatsapp';
  /** Diisi fungsi untuk menyisipkan teks polos di posisi kursor. */
  insertRef?: MutableRefObject<((text: string) => void) | null>;
}

// Shortcut ketik ala WhatsApp: *tebal*, _miring_, ~coret~ (bukan **tebal** Markdown).
const WaBold = Bold.extend({
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(\*([^*\s](?:[^*]*[^*\s])?)\*)$/, type: this.type })];
  },
  addPasteRules() { return []; },
});
const WaItalic = Italic.extend({
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(_([^_\s](?:[^_]*[^_\s])?)_)$/, type: this.type })];
  },
  addPasteRules() { return []; },
});
const WaStrike = Strike.extend({
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(~([^~\s](?:[^~]*[^~\s])?)~)$/, type: this.type })];
  },
  addPasteRules() { return []; },
});

interface SlashItem {
  key: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  run: (c: ChainedCommands) => ChainedCommands;
}

const SLASH_ITEMS: SlashItem[] = [
  { key: 'teks paragraf text', label: 'Teks', hint: 'Paragraf biasa', icon: Type, run: c => c.setParagraph() },
  { key: 'judul besar heading h2', label: 'Judul besar', hint: 'Ketik ## lalu spasi', icon: Heading2, run: c => c.setHeading({ level: 2 }) },
  { key: 'judul kecil heading h3', label: 'Judul kecil', hint: 'Ketik ### lalu spasi', icon: Heading3, run: c => c.setHeading({ level: 3 }) },
  { key: 'daftar butir bullet list', label: 'Daftar butir', hint: 'Ketik - lalu spasi', icon: List, run: c => c.toggleBulletList() },
  { key: 'daftar bernomor nomor number list', label: 'Daftar bernomor', hint: 'Ketik 1. lalu spasi', icon: ListOrdered, run: c => c.toggleOrderedList() },
  { key: 'kutipan quote', label: 'Kutipan', hint: 'Ketik > lalu spasi', icon: Quote, run: c => c.toggleBlockquote() },
  { key: 'pembatas garis divider', label: 'Pembatas', hint: 'Ketik --- ', icon: Minus, run: c => c.setHorizontalRule() },
  { key: 'tabel table', label: 'Tabel', hint: 'Tabel 3 × 3 dengan baris judul', icon: TableIcon, run: c => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { key: 'kode code', label: 'Blok kode', hint: 'Ketik ``` ', icon: Code, run: c => c.toggleCodeBlock() },
];

const filterSlash = (query: string) => SLASH_ITEMS.filter(i => i.key.includes(query.toLowerCase()));

interface SlashState {
  from: number;
  query: string;
  top: number;
  left: number;
  index: number;
}

interface ToolbarButtonProps {
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  title: string;
  children: ReactNode;
}

function ToolbarButton({ onClick, active, disabled, title, children }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onMouseDown={e => e.preventDefault()}
      onClick={onClick}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition ${
        active
          ? 'bg-primary/10 text-primary'
          : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900'
      } disabled:cursor-not-allowed disabled:opacity-40`}
    >
      {children}
    </button>
  );
}

const TABLE_CLS =
  '[&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm [&_table]:leading-6 ' +
  '[&_td]:border [&_td]:border-gray-200 [&_td]:px-3 [&_td]:py-1.5 [&_td]:align-top ' +
  '[&_th]:border [&_th]:border-gray-200 [&_th]:bg-gray-50 [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:align-top [&_th]:font-semibold ' +
  '[&_td_p]:min-h-0 [&_th_p]:min-h-0 ';

const CONTENT_DEFAULT =
  'tiptap-content min-h-[150px] w-full px-3 py-2.5 text-sm text-gray-900 focus:outline-none ' +
  '[&_p]:my-1 [&_h2]:mb-1 [&_h2]:mt-3 [&_h2]:text-base [&_h2]:font-semibold ' +
  '[&_h3]:mb-1 [&_h3]:mt-2 [&_h3]:text-sm [&_h3]:font-semibold ' +
  '[&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 ' +
  '[&_blockquote]:border-l-2 [&_blockquote]:border-gray-300 [&_blockquote]:pl-3 ' +
  '[&_blockquote]:italic [&_blockquote]:text-gray-600 ' + TABLE_CLS;

/** Tipografi ala Notion: lega, judul tegas, list dan kutipan rapi. */
const CONTENT_NOTION =
  'tiptap-content tiptap-notion mx-auto min-h-[150px] w-full max-w-3xl px-6 py-6 text-[15px] leading-7 text-gray-800 focus:outline-none ' +
  '[&_p]:my-0 [&_p]:min-h-[1.75rem] [&_strong]:font-semibold [&_strong]:text-gray-900 ' +
  '[&_h2]:mb-1 [&_h2]:mt-7 [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:leading-tight [&_h2]:text-gray-900 ' +
  '[&_h3]:mb-1 [&_h3]:mt-5 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-gray-900 ' +
  '[&>*:first-child]:mt-0 ' +
  '[&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-0.5 [&_li]:pl-1 ' +
  '[&_li::marker]:text-gray-500 ' +
  '[&_blockquote]:my-2 [&_blockquote]:border-l-[3px] [&_blockquote]:border-gray-800 [&_blockquote]:pl-4 ' +
  '[&_hr]:my-4 [&_hr]:border-gray-200 ' +
  TABLE_CLS +
  '[&_code]:rounded [&_code]:bg-gray-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[85%] [&_code]:text-rose-600 ' +
  '[&_pre]:my-2 [&_pre]:rounded-lg [&_pre]:bg-gray-50 [&_pre]:p-4 [&_pre]:text-sm [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-gray-800';

export function RichTextEditor({
  value = '',
  onChange,
  placeholder = 'Tulis sesuatu...',
  className = '',
  variant = 'default',
  insertRef,
}: RichTextEditorProps) {
  const notion = variant === 'notion';
  const whatsapp = variant === 'whatsapp';
  // Simpan callback terbaru supaya opsi editor tidak perlu dibuat ulang.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const editorRef = useRef<Editor | null>(null);

  // --- Menu perintah "/" (hanya varian notion) ---
  const [slash, setSlash] = useState<SlashState | null>(null);
  const slashRef = useRef(slash);
  slashRef.current = slash;
  const dismissedAt = useRef<number | null>(null);

  const detectSlash = (ed: Editor) => {
    if (!notion) return;
    const { $from, empty } = ed.state.selection;
    if (!empty || !$from.parent.isTextblock || $from.parent.type.name === 'codeBlock') { setSlash(null); return; }
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
    const m = /(?:^|\s)\/([\p{L}\p{N}]*)$/u.exec(before);
    if (!m) { setSlash(null); dismissedAt.current = null; return; }
    const from = $from.pos - m[1].length - 1;
    if (dismissedAt.current === from) return;
    const coords = ed.view.coordsAtPos(from);
    setSlash(prev => ({
      from,
      query: m[1],
      top: coords.bottom + 6,
      left: coords.left,
      index: prev && prev.from === from && prev.query === m[1] ? prev.index : 0,
    }));
  };

  const chooseSlash = (item: SlashItem) => {
    const ed = editorRef.current;
    const s = slashRef.current;
    if (!ed || !s) return;
    item.run(ed.chain().focus().deleteRange({ from: s.from, to: ed.state.selection.from })).run();
    setSlash(null);
  };
  const chooseRef = useRef(chooseSlash);
  chooseRef.current = chooseSlash;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: whatsapp ? false : { levels: [2, 3] }, bold: false, italic: false, strike: false }),
      WaBold,
      WaItalic,
      WaStrike,
      // Tabel: paste dari Excel/Google Sheets/Notion tetap jadi tabel.
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      Placeholder.configure(
        notion
          ? {
              showOnlyCurrent: true,
              placeholder: ({ editor: ed, node }) => {
                if (ed.isEmpty) return placeholder;
                if (node.type.name === 'heading') return 'Judul';
                return node.type.name === 'paragraph' ? "Ketik '/' untuk perintah…" : '';
              },
            }
          : { placeholder }
      ),
    ],
    content: textToHtml(value),
    editorProps: {
      // Paste dari Notion/Google Docs/web (HTML) memakai format aslinya. Teks polos
      // (mis. dari WhatsApp atau ChatGPT) dibaca sebagai *tebal*, ## judul, - butir.
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        if (!data || data.getData('text/html')) return false;
        const text = data.getData('text/plain');
        if (!text || !editorRef.current) return false;
        event.preventDefault();
        editorRef.current.chain().focus().insertContent(textToHtml(text)).run();
        return true;
      },
      // Salin keluar dalam format yang sama dengan yang disimpan.
      clipboardTextSerializer: slice => docToText({ type: 'doc', content: slice.content.toJSON() ?? [] }),
      handleKeyDown: (_view, event) => {
        const s = slashRef.current;
        if (!s) return false;
        const items = filterSlash(s.query);
        if (!items.length) return false;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const step = event.key === 'ArrowDown' ? 1 : -1;
          setSlash({ ...s, index: (s.index + step + items.length) % items.length });
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          chooseRef.current(items[Math.min(s.index, items.length - 1)]);
          return true;
        }
        if (event.key === 'Escape') {
          dismissedAt.current = s.from;
          setSlash(null);
          return true;
        }
        return false;
      },
      attributes: { class: notion ? CONTENT_NOTION : CONTENT_DEFAULT },
    },
    onUpdate: ({ editor: ed }) => {
      onChangeRef.current(docToText(ed.getJSON()));
      detectSlash(ed as Editor);
    },
    onSelectionUpdate: ({ editor: ed }) => detectSlash(ed as Editor),
    onBlur: () => setSlash(null),
  });
  editorRef.current = editor;
  if (insertRef) insertRef.current = text => editorRef.current?.chain().focus().insertContent({ type: 'text', text }).run();

  // Menu "/" memakai posisi layar; tutup saat halaman digulir.
  useEffect(() => {
    if (!slash) return;
    const close = () => setSlash(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [Boolean(slash)]);

  if (!editor) return null;

  const formatButtons = (
    <>
      <ToolbarButton title="Tebal (Ctrl+B)" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
        <BoldIcon className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton title="Miring (Ctrl+I)" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <ItalicIcon className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton title="Coret" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}>
        <Strikethrough className="h-4 w-4" />
      </ToolbarButton>
      {!whatsapp && <>
      <span className="mx-1 h-5 w-px bg-gray-200" />
      <ToolbarButton title="Judul besar" active={editor.isActive('heading', { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
        <Heading2 className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton title="Judul kecil" active={editor.isActive('heading', { level: 3 })} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}>
        <Heading3 className="h-4 w-4" />
      </ToolbarButton>
      </>}
      <span className="mx-1 h-5 w-px bg-gray-200" />
      <ToolbarButton title="Daftar butir" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <List className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton title="Daftar bernomor" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton title="Kutipan" active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
        <Quote className="h-4 w-4" />
      </ToolbarButton>
    </>
  );

  const slashItems = slash ? filterSlash(slash.query) : [];

  return (
    <div
      className={`w-full overflow-hidden rounded-xl border border-gray-300 bg-white transition focus-within:border-primary/40 focus-within:ring-1 focus-within:ring-primary/20 ${className}`}
    >
      {!notion && (
        <div className="flex flex-wrap items-center gap-1 border-b border-gray-200 bg-gray-50/70 px-2 py-1.5">
          {formatButtons}
          <span className="mx-1 h-5 w-px bg-gray-200" />
          <ToolbarButton title="Undo" disabled={!editor.can().chain().focus().undo().run()} onClick={() => editor.chain().focus().undo().run()}>
            <Undo2 className="h-4 w-4" />
          </ToolbarButton>
          <ToolbarButton title="Redo" disabled={!editor.can().chain().focus().redo().run()} onClick={() => editor.chain().focus().redo().run()}>
            <Redo2 className="h-4 w-4" />
          </ToolbarButton>
        </div>
      )}

      {notion && (
        <BubbleMenu
          editor={editor}
          tippyOptions={{ duration: 100, maxWidth: 'none' }}
          className="flex items-center gap-0.5 rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
        >
          {formatButtons}
        </BubbleMenu>
      )}

      {editor.isActive('table') && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1 border-b border-gray-200 bg-white/95 px-3 py-1.5 text-xs backdrop-blur">
          <span className="mr-1 inline-flex items-center gap-1 font-medium text-gray-500">
            <TableIcon className="h-3.5 w-3.5" /> Tabel
          </span>
          {[
            { label: '+ Baris', run: () => editor.chain().focus().addRowAfter().run() },
            { label: '+ Kolom', run: () => editor.chain().focus().addColumnAfter().run() },
            { label: '− Baris', run: () => editor.chain().focus().deleteRow().run() },
            { label: '− Kolom', run: () => editor.chain().focus().deleteColumn().run() },
            { label: 'Baris judul', run: () => editor.chain().focus().toggleHeaderRow().run() },
          ].map(b => (
            <button
              key={b.label}
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={b.run}
              className="rounded-md px-2 py-1 text-gray-600 transition hover:bg-gray-100 hover:text-gray-900"
            >
              {b.label}
            </button>
          ))}
          <button
            type="button"
            onMouseDown={e => e.preventDefault()}
            onClick={() => editor.chain().focus().deleteTable().run()}
            className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-danger transition hover:bg-danger/5"
          >
            <Trash2 className="h-3.5 w-3.5" /> Hapus tabel
          </button>
        </div>
      )}

      <div className="overflow-x-auto">
        <EditorContent editor={editor} />
      </div>

      {notion && slash && slashItems.length > 0 && (
        <div
          style={{ top: slash.top, left: slash.left }}
          className="fixed z-50 max-h-80 w-64 overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          onMouseDown={e => e.preventDefault()}
        >
          <p className="px-2 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-gray-400">Blok</p>
          {slashItems.map((item, i) => {
            const Icon = item.icon;
            const active = i === Math.min(slash.index, slashItems.length - 1);
            return (
              <button
                key={item.key}
                type="button"
                onMouseEnter={() => setSlash({ ...slash, index: i })}
                onClick={() => chooseSlash(item)}
                className={`flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left ${active ? 'bg-gray-100' : ''}`}
              >
                <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-gray-200 bg-white">
                  <Icon className="h-4 w-4 text-gray-600" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm text-gray-900">{item.label}</span>
                  <span className="block truncate text-xs text-gray-400">{item.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
