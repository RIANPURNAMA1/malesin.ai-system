/**
 * Format simpan untuk RichTextEditor: teks bergaya WhatsApp yang tetap enak
 * dibaca AI dan aman dikirim ke chat.
 *
 *   *tebal*  _miring_  ~coret~  `kode`
 *   ## Judul besar   ### Judul kecil
 *   - butir           1. butir bernomor     > kutipan     ---
 *
 * Satu blok = satu baris; baris kosong = paragraf kosong, sehingga isi yang
 * disimpan lalu dimuat ulang tampil persis sama.
 */

interface PMNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: { type: string }[];
}

// ---------------------------------------------------------------------------
// Teks → HTML (untuk isi awal editor dan paste teks polos)
// ---------------------------------------------------------------------------

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function inlineToHtml(text: string): string {
  const codes: string[] = [];
  let s = escapeHtml(text).replace(/`([^`\n]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s
    .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '<strong>$1</strong>') // **tebal** (Markdown)
    .replace(/\*(\S(?:[^*\n]*?\S)?)\*/g, '<strong>$1</strong>') // *tebal* (WhatsApp)
    .replace(/(^|[^\p{L}\p{N}_])__(\S(?:.*?\S)?)__(?=[^\p{L}\p{N}_]|$)/gu, '$1<strong>$2</strong>')
    .replace(/(^|[^\p{L}\p{N}_])_(\S(?:[^_\n]*?\S)?)_(?=[^\p{L}\p{N}_]|$)/gu, '$1<em>$2</em>')
    .replace(/~~(\S(?:.*?\S)?)~~/g, '<s>$1</s>')
    .replace(/~(\S(?:[^~\n]*?\S)?)~/g, '<s>$1</s>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}

const LIST_RE = /^(\s*)(?:([-*•])|(\d+)\.)\s+(.*)$/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR_RE = /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/;

/** "| a | b \| c |" → ["a", "b | c"] */
function splitTableRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
}

/** Tabel Markdown (baris diawali dan diakhiri "|"). Baris pemisah "| --- |" menandai baris judul. */
function tableToHtml(rows: string[]): string {
  const hasHeader = rows.length > 1 && TABLE_SEPARATOR_RE.test(rows[1]);
  const body = rows.filter((_, i) => !(hasHeader && i === 1)).map(splitTableRow);
  const width = Math.max(...body.map(r => r.length));
  const cell = (text: string, tag: 'th' | 'td') =>
    `<${tag}>${text.split(/<br\s*\/?>/i).map(p => `<p>${inlineToHtml(p.trim())}</p>`).join('')}</${tag}>`;
  const html = body.map((r, i) => {
    const tag = hasHeader && i === 0 ? 'th' : 'td';
    const cells = Array.from({ length: width }, (_, c) => cell(r[c] ?? '', tag));
    return `<tr>${cells.join('')}</tr>`;
  });
  return `<table><tbody>${html.join('')}</tbody></table>`;
}

export function textToHtml(text: string): string {
  if (!text.trim()) return '';
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];

  // Tumpukan list terbuka: tag + indentasi.
  const stack: { tag: 'ul' | 'ol'; indent: number }[] = [];
  const closeLists = (toIndent = -1) => {
    while (stack.length && stack[stack.length - 1].indent > toIndent) {
      out.push(`</li></${stack.pop()!.tag}>`);
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Blok kode ```
    if (/^\s*```/.test(line)) {
      closeLists();
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    if (TABLE_ROW_RE.test(line)) {
      closeLists();
      const rows: string[] = [];
      while (i < lines.length && TABLE_ROW_RE.test(lines[i])) rows.push(lines[i++]);
      i--;
      out.push(tableToHtml(rows));
      continue;
    }

    const list = LIST_RE.exec(line);
    if (list) {
      const indent = list[1].replace(/\t/g, '  ').length;
      const tag = list[2] ? 'ul' : 'ol';
      const top = stack[stack.length - 1];
      if (top && indent < top.indent) closeLists(indent);
      const current = stack[stack.length - 1];
      if (!current || indent > current.indent) {
        const start = tag === 'ol' && list[3] !== '1' ? ` start="${Number(list[3])}"` : '';
        out.push(`<${tag}${start}><li>`);
        stack.push({ tag, indent });
      } else if (current.tag !== tag) {
        out.push(`</li></${stack.pop()!.tag}>`);
        const start = tag === 'ol' && list[3] !== '1' ? ` start="${Number(list[3])}"` : '';
        out.push(`<${tag}${start}><li>`);
        stack.push({ tag, indent });
      } else {
        out.push('</li><li>');
      }
      out.push(`<p>${inlineToHtml(list[4])}</p>`);
      continue;
    }

    // Baris menjorok di bawah butir list = paragraf lanjutan butir tersebut.
    if (stack.length && /^\s{2,}\S/.test(line)) {
      out.push(`<p>${inlineToHtml(line.trim())}</p>`);
      continue;
    }

    closeLists();

    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length === 3 ? 3 : 2;
      out.push(`<h${level}>${inlineToHtml(heading[2])}</h${level}>`);
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(`<p>${inlineToHtml(lines[i].replace(/^\s*>\s?/, ''))}</p>`);
        i++;
      }
      i--;
      out.push(`<blockquote>${quote.join('')}</blockquote>`);
      continue;
    }

    if (/^\s*(-{3,}|_{3,})\s*$/.test(line)) {
      out.push('<hr>');
      continue;
    }

    out.push(`<p>${inlineToHtml(line)}</p>`);
  }
  closeLists();
  return out.join('');
}

// ---------------------------------------------------------------------------
// Dokumen editor (JSON ProseMirror) → teks
// ---------------------------------------------------------------------------

const MARK_CHARS: Record<string, string> = { bold: '*', italic: '_', strike: '~', code: '`' };
const MARK_ORDER = ['code', 'strike', 'italic', 'bold'];

function wrap(text: string, marks: string[]): string {
  if (!marks.length || !text.trim()) return text;
  // Penanda WhatsApp harus menempel ke huruf: spasi di tepi dipindah ke luar.
  const lead = text.match(/^\s*/)![0];
  const trail = text.match(/\s*$/)![0];
  let core = text.trim();
  for (const m of MARK_ORDER) if (marks.includes(m)) core = `${MARK_CHARS[m]}${core}${MARK_CHARS[m]}`;
  return `${lead}${core}${trail}`;
}

function inlineToText(nodes: PMNode[] = []): string {
  // Gabungkan potongan teks bertetangga yang tanda (mark)-nya sama.
  const runs: { text: string; marks: string[] }[] = [];
  for (const n of nodes) {
    if (n.type === 'hardBreak') { runs.push({ text: '\n', marks: [] }); continue; }
    if (n.type !== 'text' || !n.text) continue;
    const marks = (n.marks ?? []).map(m => m.type).filter(t => t in MARK_CHARS).sort();
    const last = runs[runs.length - 1];
    if (last && last.marks.join() === marks.join() && last.text !== '\n') last.text += n.text;
    else runs.push({ text: n.text, marks });
  }
  return runs.map(r => wrap(r.text, r.marks)).join('');
}

function blockToLines(node: PMNode, indent = ''): string[] {
  switch (node.type) {
    case 'paragraph':
      return inlineToText(node.content).split('\n').map(l => indent + l);
    case 'heading': {
      const level = Number(node.attrs?.level) === 3 ? '###' : '##';
      return [`${indent}${level} ${inlineToText(node.content).replace(/\n/g, ' ')}`];
    }
    case 'bulletList':
    case 'orderedList': {
      const ordered = node.type === 'orderedList';
      let n = Number(node.attrs?.start ?? 1) || 1;
      const lines: string[] = [];
      for (const item of node.content ?? []) {
        const marker = ordered ? `${n++}. ` : '- ';
        const children = item.content ?? [];
        children.forEach((child, i) => {
          if (i === 0 && child.type === 'paragraph') {
            const [first, ...rest] = inlineToText(child.content).split('\n');
            lines.push(`${indent}${marker}${first}`);
            rest.forEach(l => lines.push(`${indent}  ${l}`));
          } else {
            if (i === 0) lines.push(`${indent}${marker}`.trimEnd());
            lines.push(...blockToLines(child, `${indent}  `));
          }
        });
        if (!children.length) lines.push(`${indent}${marker}`.trimEnd());
      }
      return lines;
    }
    case 'blockquote':
      return (node.content ?? []).flatMap(c => blockToLines(c)).map(l => `${indent}> ${l}`.trimEnd());
    case 'codeBlock':
      return [`${indent}\`\`\``, ...(node.content ?? []).map(c => c.text ?? '').join('').split('\n'), `${indent}\`\`\``];
    case 'table': {
      const rows = node.content ?? [];
      const cellText = (cell: PMNode) =>
        (cell.content ?? [])
          .flatMap(c => blockToLines(c))
          .filter(l => l.trim())
          .join('<br>')
          .replace(/\|/g, '\\|') || ' ';
      const lines = rows.map(r => `| ${(r.content ?? []).map(cellText).join(' | ')} |`);
      const headerRow = rows[0]?.content?.every(c => c.type === 'tableHeader');
      if (headerRow && lines.length) {
        lines.splice(1, 0, `| ${(rows[0].content ?? []).map(() => '---').join(' | ')} |`);
      }
      return lines.map(l => indent + l);
    }
    case 'horizontalRule':
      return [`${indent}---`];
    default:
      return node.content ? node.content.flatMap(c => blockToLines(c, indent)) : [];
  }
}

export function docToText(doc: PMNode): string {
  const lines = (doc.content ?? []).flatMap(n => blockToLines(n));
  // Paragraf kosong di akhir dokumen tidak disimpan.
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join('\n');
}
