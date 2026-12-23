import { isValidPhone, normalizePhone } from './broadcast.policy';

export const MAX_NUMBERS = 5000;

/** Daftar tempelan/CSV "nomor,nama" (nama opsional) → nomor unik ternormalisasi. */
export function parseNumberList(text: string) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const entries = new Map<string, string>();
  let invalid = 0;
  let duplicates = 0;
  for (const line of lines) {
    const [rawPhone = '', ...nameParts] = line.split(/[,;\t]/);
    const phone = normalizePhone(rawPhone);
    if (!isValidPhone(phone)) invalid++;
    else if (entries.has(phone)) duplicates++;
    else entries.set(phone, nameParts.join(' ').trim() || phone);
  }
  return { entries, total: lines.length, invalid, duplicates };
}
