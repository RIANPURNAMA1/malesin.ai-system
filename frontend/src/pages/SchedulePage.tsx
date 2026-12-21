import { useState, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { postService } from '../services/index';
import CreatePostModal from '../components/schedule/CreatePostModal';
import { Post } from '../types';
import { Calendar, Clock, Image, Instagram, Plus, Send, Edit2, Trash2, ExternalLink, Loader2, CheckCircle2, AlertCircle, Play } from 'lucide-react';
import TikTokIcon from '../components/TikTokIcon';
import TikTokPostModal from '../components/TikTokPostModal';
import toast from 'react-hot-toast';

const tabs = ['Instagram', 'TikTok'];

const API_BASE = import.meta.env.VITE_API_URL?.replace(/\/api$/, '') || '';
const mediaUrl = (url: string) => url.startsWith('/') ? `${API_BASE}${url}` : url;

const statusStyles: Record<string, string> = {
  DRAFT: 'bg-gray-100 text-gray-500',
  SCHEDULED: 'bg-primary/10 text-primary',
  PUBLISHING: 'bg-yellow-100 text-yellow-600',
  PUBLISHED: 'bg-green-100 text-green-600',
  FAILED: 'bg-red-100 text-red-500',
};

const statusLabels: Record<string, string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Terjadwal',
  PUBLISHING: 'Memposting',
  PUBLISHED: 'Terbit',
  FAILED: 'Gagal',
};

const typeLabels: Record<string, string> = { feed: 'Postingan', reel: 'Reel', story: 'Story' };
const isVideoUrl = (url: string) => /\.(mp4|mov|m4v|avi)(\?|#|$)/i.test(url);
const errMsg = (err: any, fallback: string) => err?.response?.data?.message || err?.message || fallback;

export default function SchedulePage() {
  const [activeTab, setActiveTab] = useState('Instagram');
  const [showModal, setShowModal] = useState(false);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['posts', activeTab],
    queryFn: () => postService.list({ platform: activeTab.toUpperCase(), limit: 50 }),
  });

  const deleteMutation = useMutation({
    mutationFn: postService.delete,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['posts'] }); toast.success('Post dihapus'); },
    onError: (err: any) => toast.error(errMsg(err, 'Gagal menghapus post')),
  });

  const publishMutation = useMutation({
    mutationFn: postService.publishNow,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['posts'] });
      toast.success('Post sedang diproses untuk diposting');
    },
    onError: (err: any) => {
      qc.invalidateQueries({ queryKey: ['posts'] });
      toast.error(errMsg(err, 'Gagal memposting'));
    },
  });

  // Status Zernio diselaraskan server tiap 60 detik; segarkan daftar selama masih ada post yang menunggu.
  useEffect(() => {
    const waiting = (data?.posts ?? []).some(p => p.status === 'PUBLISHING' || p.status === 'SCHEDULED');
    if (!waiting) return;
    const t = setInterval(() => qc.invalidateQueries({ queryKey: ['posts'] }), 30_000);
    return () => clearInterval(t);
  }, [data, qc]);

  const confirmDelete = (post: Post) => {
    if (window.confirm('Hapus post ini? Jadwal di Zernio juga akan dibatalkan.')) deleteMutation.mutate(post.id);
  };
  const confirmPublish = (post: Post) => {
    if (window.confirm('Posting sekarang ke akun Instagram?')) publishMutation.mutate(post.id);
  };

  const posts = data?.posts || [];

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="flex-shrink-0 px-6 lg:px-8 pt-6 pb-0">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl lg:text-3xl font-bold text-gray-900">Jadwal Posting</h1>
            <p className="text-sm text-gray-500 mt-1">Buat, jadwalkan, dan kelola postingan Instagram & TikTok</p>
          </div>
          <button onClick={() => setShowModal(true)} className="gradient-btn px-5 py-2.5 text-sm">
            <Plus className="w-4 h-4" />
            Buat Postingan
          </button>
        </div>

        <div className="flex border-b border-gray-200 gap-6 mt-6">
          {tabs.map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className="flex items-center gap-2 pb-3 text-sm font-medium transition-all border-b-2"
              style={{
                color: activeTab === tab ? '#0E3F96' : '#6b7280',
                borderBottomColor: activeTab === tab ? '#0E3F96' : 'transparent',
              }}
            >
              {tab === 'Instagram' ? <Instagram className="w-4 h-4" /> : <TikTokIcon size="16" />}
              {tab}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-6 lg:px-8 py-6">
        {isLoading ? (
          <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
        ) : posts.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-gray-400">
            <div className="w-16 h-16 rounded-full bg-primary/10 text-primary flex items-center justify-center mb-3">
              <Calendar className="w-8 h-8" />
            </div>
            <p className="text-gray-700 font-semibold">Belum ada postingan</p>
            <p className="text-sm mt-1">Buat jadwal postingan {activeTab} pertamamu.</p>
            <button onClick={() => setShowModal(true)} className="gradient-btn px-4 py-2 text-sm mt-4">
              <Plus className="w-4 h-4" />
              Buat Postingan
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-3.5 px-3 text-xs font-semibold text-gray-400 uppercase tracking-wider">Media</th>
                  <th className="text-left py-3.5 px-3 text-xs font-semibold text-gray-400 uppercase tracking-wider">Keterangan</th>
                  <th className="text-left py-3.5 px-3 text-xs font-semibold text-gray-400 uppercase tracking-wider">Jadwal</th>
                  <th className="text-left py-3.5 px-3 text-xs font-semibold text-gray-400 uppercase tracking-wider">Status</th>
                  <th className="text-right py-3.5 px-3 text-xs font-semibold text-gray-400 uppercase tracking-wider">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {posts.map(post => (
                  <tr key={post.id} className="border-b border-gray-100 hover:bg-gray-50/50 transition-colors">
                    <td className="py-3.5 px-3">
                      <div className="relative w-12 h-12 rounded-lg bg-gray-100 flex items-center justify-center overflow-hidden flex-shrink-0">
                        {(post.mediaUrls?.length ?? 0) > 1 && (
                          <span className="absolute bottom-0 right-0 z-10 rounded-tl-md bg-black/60 px-1 text-[10px] font-medium text-white">+{post.mediaUrls.length - 1}</span>
                        )}
                        {post.mediaUrls?.[0] ? (
                          isVideoUrl(post.mediaUrls[0]) ? (
                            <div className="relative w-full h-full">
                              <video src={mediaUrl(post.mediaUrls[0])} className="w-full h-full object-cover" muted />
                              <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                                <Play className="w-5 h-5 text-white" />
                              </div>
                            </div>
                          ) : (
                            <img src={mediaUrl(post.mediaUrls[0])} alt="" className="w-full h-full object-cover" />
                          )
                        ) : (
                          <Image className="w-5 h-5 text-gray-300" />
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-3">
                      <p className="text-gray-700 font-medium line-clamp-1 max-w-xs">{post.caption || 'Tanpa keterangan'}</p>
                      {post.platform === 'INSTAGRAM' && post.options?.postType && (
                        <span className="mt-1 inline-block rounded-md bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-500">{typeLabels[post.options.postType] ?? post.options.postType}</span>
                      )}
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-2.5 text-gray-500">
                        {post.scheduledAt ? (
                          <>
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5" />
                              {new Date(post.scheduledAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                            </span>
                            <span className="flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {new Date(post.scheduledAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-3">
                      <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${statusStyles[post.status] || 'bg-gray-100 text-gray-500'}`}>
                        {post.status === 'PUBLISHING' && <Loader2 className="w-3 h-3 inline mr-1 animate-spin" />}
                        {post.status === 'PUBLISHED' && <CheckCircle2 className="w-3 h-3 inline mr-1" />}
                        {post.status === 'FAILED' && <AlertCircle className="w-3 h-3 inline mr-1" />}
                        {statusLabels[post.status] ?? post.status}
                      </span>
                      {post.status === 'FAILED' && post.errorMessage && (
                        <p className="mt-1 max-w-[220px] text-[11px] leading-snug text-red-500 line-clamp-2" title={post.errorMessage}>{post.errorMessage}</p>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {post.platform === 'INSTAGRAM' && post.status !== 'PUBLISHED' && post.status !== 'PUBLISHING' && (
                          <button
                            onClick={() => setEditingPost(post)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-primary hover:bg-primary/10 transition-all"
                            title="Ubah"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}
                        {post.status === 'DRAFT' || post.status === 'SCHEDULED' || post.status === 'FAILED' ? (
                          <button
                            onClick={() => confirmPublish(post)}
                            disabled={publishMutation.isPending}
                            className="p-1.5 rounded-lg text-primary hover:bg-primary/10 transition-all disabled:opacity-50"
                            title={post.status === 'FAILED' ? 'Coba posting lagi' : 'Posting sekarang'}
                          >
                            {publishMutation.isPending && publishMutation.variables === post.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                          </button>
                        ) : null}
                        {post.permalink && (
                          <a
                            href={post.permalink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-all"
                            title="Buka postingan"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </a>
                        )}
                        <button
                          onClick={() => confirmDelete(post)}
                          disabled={deleteMutation.isPending}
                          title="Hapus"
                          className="p-1.5 rounded-lg text-gray-400 hover:text-danger hover:bg-red-50 transition-all disabled:opacity-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal ? (
        activeTab === 'TikTok' ? (
          <TikTokPostModal onClose={() => setShowModal(false)} />
        ) : (
          <CreatePostModal onClose={() => setShowModal(false)} />
        )
      ) : null}
      {editingPost && <CreatePostModal key={editingPost.id} post={editingPost} onClose={() => setEditingPost(null)} />}
    </div>
  );
}
