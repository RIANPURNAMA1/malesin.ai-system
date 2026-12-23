import { useState } from 'react';
import { ImagePlus, Loader2, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { knowledgeFileService } from '../../services/index';
import { errMsg } from './api';

/** Unggah gambar header template (JPG/PNG, maks. 5MB sesuai batas Meta). */
export default function HeaderImageInput({ value, onChange, hint }: { value: string | null; onChange: (url: string | null) => void; hint: string }) {
  const [uploading, setUploading] = useState(false);

  const upload = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) return toast.error('Gambar harus JPG atau PNG');
    if (file.size > 5 * 1024 * 1024) return toast.error('Maksimal 5MB');
    setUploading(true);
    try {
      const [up] = await knowledgeFileService.upload([file]);
      onChange(up.url);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setUploading(false);
    }
  };

  return value ? (
    <div className="flex items-center gap-3 rounded-lg border border-gray-200 bg-white p-2">
      <img src={value} alt="Gambar header" className="h-14 w-14 rounded object-cover" />
      <span className="flex-1 text-xs text-gray-500">{hint}</span>
      <button type="button" onClick={() => onChange(null)} className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500" aria-label="Hapus gambar"><Trash2 className="h-4 w-4" /></button>
    </div>
  ) : (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-primary hover:underline">
      {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />} {hint}
      <input type="file" accept="image/jpeg,image/png" hidden disabled={uploading} onChange={e => upload(e.target)} />
    </label>
  );
}
