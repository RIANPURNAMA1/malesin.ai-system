import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Bot, Clock, Repeat, Route, KanbanSquare, ReceiptText, Megaphone, Link2, MessageSquare,
  ArrowRight, ChevronRight, Minus, Plus, Moon, RefreshCw, RotateCcw, X,
} from 'lucide-react';
import api from '../services/api';
import { Spinner } from '../components/ui/index';

interface Overview {
  last24h: { aiReplies: number; followUps: number; pipelineReads: number; stageMoves: number; paymentProofs: number };
  agents: {
    id: string; name: string; isActive: boolean; provider: string; model: string; channels: string[];
    schedule: { enabled: boolean; activeNow: boolean };
    followUp: { enabled: boolean; steps: number };
    routing: { escalation: boolean; rules: number };
    tokenSaver: 'OFF' | 'BALANCED' | 'MAX' | 'CUSTOM';
  }[];
  pipelines: { id: string; name: string; isDefault: boolean; autoMode: 'AUTO' | 'SUGGEST' | 'MANUAL'; autoCreateDeals: boolean; lostAfterDays: number; paymentProof: boolean }[];
  broadcasts: { running: number; scheduled: number; paused: number; draft: number };
  leadSources: { active: number; total: number };
  channels: { id: string; name: string; type: string; isActive: boolean; aiEnabled: boolean }[];
}

const AUTO_MODE = { AUTO: 'Otomatis', SUGGEST: 'Saran saja', MANUAL: 'Manual' } as const;
const SAVER = { OFF: 'Mati', BALANCED: 'Seimbang', MAX: 'Maksimal', CUSTOM: 'Custom' } as const;

/* ------------------------------------------------------------------ */
/* Tata letak canvas                                                   */
/* ------------------------------------------------------------------ */

const CANVAS = { w: 1200, h: 900 };
/** Posisi awal ditulis relatif terhadap alur, lalu digeser ke tengah canvas. */
const OFFSET_X = 240;
const NODE = { w: 190, h: 88 };
const PILL = { w: 100, h: 32 };
const LAYOUT_KEY = 'automation-layout';

type Point = { x: number; y: number };
type PosId = NodeId | 'silent';
type Layout = Partial<Record<PosId, Point>>;

function loadLayout(): Layout {
  try { return JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}') ?? {}; } catch { return {}; }
}

type NodeId = 'trigger' | 'leadSource' | 'schedule' | 'ai' | 'routing' | 'followUp' | 'pipeline' | 'payment' | 'broadcast';
type Tone = 'violet' | 'orange' | 'pink' | 'teal' | 'blue';

const TONES: Record<Tone, { head: string; icon: string; ring: string }> = {
  violet: { head: 'bg-violet-50 text-violet-700', icon: 'bg-violet-600', ring: 'border-violet-400' },
  orange: { head: 'bg-orange-50 text-orange-700', icon: 'bg-orange-500', ring: 'border-orange-400' },
  pink: { head: 'bg-pink-50 text-pink-600', icon: 'bg-pink-500', ring: 'border-pink-400' },
  teal: { head: 'bg-teal-50 text-teal-700', icon: 'bg-teal-600', ring: 'border-teal-400' },
  blue: { head: 'bg-primary/10 text-primary', icon: 'bg-primary', ring: 'border-primary' },
};

interface FlowNode {
  id: NodeId;
  x: number;
  y: number;
  tone: Tone;
  icon: typeof Bot;
  kind: string;
  title: string;
  on: boolean;
  tags?: string[];
  description: string;
  details: { label: string; value: string }[];
  to: string;
  action: string;
}

const EDGES: { from: PosId; to: PosId; label?: string; active: (on: Record<NodeId, boolean>) => boolean }[] = [
  { from: 'leadSource', to: 'trigger', active: on => on.leadSource },
  { from: 'trigger', to: 'schedule', active: on => on.trigger },
  { from: 'schedule', to: 'silent', label: 'di luar', active: on => !on.schedule },
  { from: 'schedule', to: 'ai', label: 'jam kerja', active: on => on.schedule && on.ai },
  { from: 'ai', to: 'routing', active: on => on.ai && on.routing },
  { from: 'ai', to: 'followUp', active: on => on.ai && on.followUp },
  { from: 'ai', to: 'pipeline', active: on => on.ai && on.pipeline },
  { from: 'ai', to: 'payment', active: on => on.ai && on.payment },
];

/** Garis siku bersudut membulat: atas/bawah kalau ada jarak vertikal, selain itu samping. */
function connect(a: Point & { w: number; h: number }, b: Point & { w: number; h: number }) {
  const down = b.y >= a.y + a.h + 16;
  const up = a.y >= b.y + b.h + 16;
  const vertical = down || up;
  const right = b.x + b.w / 2 >= a.x + a.w / 2;
  const s = vertical
    ? { x: a.x + a.w / 2, y: down ? a.y + a.h : a.y }
    : { x: right ? a.x + a.w : a.x, y: a.y + a.h / 2 };
  const t = vertical
    ? { x: b.x + b.w / 2, y: down ? b.y : b.y + b.h }
    : { x: right ? b.x : b.x + b.w, y: b.y + b.h / 2 };
  const mid = { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 };
  const r = Math.min(10, Math.abs(t.x - s.x) / 2, Math.abs(t.y - s.y) / 2);
  const dx = Math.sign(t.x - s.x);
  const dy = Math.sign(t.y - s.y);
  const d = vertical
    ? `M${s.x} ${s.y} V${mid.y - r * dy} Q${s.x} ${mid.y} ${s.x + r * dx} ${mid.y} H${t.x - r * dx} Q${t.x} ${mid.y} ${t.x} ${mid.y + r * dy} V${t.y}`
    : `M${s.x} ${s.y} H${mid.x - r * dx} Q${mid.x} ${s.y} ${mid.x} ${s.y + r * dy} V${t.y - r * dy} Q${mid.x} ${t.y} ${mid.x + r * dx} ${t.y} H${t.x}`;
  // Label diletakkan di ruas terakhir/tengah supaya tidak menimpa kartu.
  const label = vertical ? { x: t.x, y: (mid.y + t.y) / 2 } : mid;
  return { d, at: label };
}

/** Seret elemen di canvas; gerakan di bawah 4px tetap dianggap klik. */
function useDragNode(pos: Point, zoom: number, onMove: (p: Point) => void, onDrop: () => void) {
  const start = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const moved = useRef(false);
  const end = () => {
    if (start.current && moved.current) onDrop();
    start.current = null;
  };
  return {
    wasDragged: () => moved.current,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.button !== 0) return;
        start.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y };
        moved.current = false;
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: React.PointerEvent) => {
        const from = start.current;
        if (!from) return;
        const dx = e.clientX - from.px;
        const dy = e.clientY - from.py;
        if (!moved.current && Math.hypot(dx, dy) < 4) return;
        moved.current = true;
        onMove({ x: Math.round(from.x + dx / zoom), y: Math.round(from.y + dy / zoom) });
      },
      onPointerUp: end,
      onPointerCancel: end,
    },
  };
}

interface DragProps { pos: Point; zoom: number; onMove: (p: Point) => void; onDrop: () => void }

function EdgeLabel({ x, y, children }: { x: number; y: number; children: React.ReactNode }) {
  return (
    <span className="absolute -translate-x-1/2 -translate-y-1/2 rounded-md bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500" style={{ left: x, top: y }}>
      {children}
    </span>
  );
}

function NodeCard({ node, selected, onSelect, pos, zoom, onMove, onDrop }: DragProps & { node: FlowNode; selected: boolean; onSelect: () => void }) {
  const drag = useDragNode(pos, zoom, onMove, onDrop);
  const tone = TONES[node.tone];
  const Icon = node.icon;
  return (
    <button
      type="button"
      data-node
      {...drag.handlers}
      onClick={e => { if (e.detail === 0 || !drag.wasDragged()) onSelect(); }}
      style={{ left: pos.x, top: pos.y, width: NODE.w, height: NODE.h }}
      className={`absolute flex cursor-move touch-none select-none flex-col overflow-hidden rounded-xl border bg-white p-1 text-left shadow-sm transition hover:shadow-md ${
        selected ? `${tone.ring} shadow-md` : 'border-gray-200'
      }`}
    >
      <span className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold ${tone.head}`}>
        <span className={`flex h-4 w-4 items-center justify-center rounded-full text-white ${tone.icon}`}><Icon className="h-2.5 w-2.5" /></span>
        <span className="flex-1">{node.kind}</span>
        <span className={`h-2 w-2 rounded-full ${node.on ? 'bg-emerald-500' : 'bg-gray-300'}`} title={node.on ? 'Aktif' : 'Mati'} />
      </span>
      <span className="truncate px-2 pt-2 text-xs text-gray-800">{node.title}</span>
      {node.tags && (
        <span className="flex gap-1 overflow-hidden px-2 pt-1.5">
          {node.tags.map(t => <span key={t} className="whitespace-nowrap rounded bg-gray-100 px-1.5 text-[10px] text-gray-500">{t}</span>)}
        </span>
      )}
    </button>
  );
}

function SilentPill({ pos, zoom, onMove, onDrop }: DragProps) {
  const drag = useDragNode(pos, zoom, onMove, onDrop);
  return (
    <span
      data-node
      {...drag.handlers}
      style={{ left: pos.x, top: pos.y, width: PILL.w, height: PILL.h }}
      className="absolute flex cursor-move touch-none select-none items-center justify-center gap-1.5 rounded-full border border-gray-200 bg-white text-xs text-gray-700 shadow-sm"
    >
      <Moon className="h-3.5 w-3.5 text-pink-500" />
      AI diam
    </span>
  );
}

function buildNodes(data: Overview, agent: Overview['agents'][number] | undefined): FlowNode[] {
  const pipeline = data.pipelines.find(p => p.isDefault) ?? data.pipelines[0];
  const agentUrl = agent ? `/ai-agents/${agent.id}` : '/ai-agents/new';
  const agentAction = agent ? 'Atur' : 'Buat agent';
  const connected = data.channels.filter(c => c.isActive);
  const bc = data.broadcasts;

  return [
    {
      id: 'trigger', x: 250, y: 28, tone: 'violet', icon: MessageSquare, kind: 'Trigger', title: 'Chat masuk dari pelanggan',
      on: connected.length > 0, tags: [`${connected.length} kanal terhubung`],
      description: 'AI membalas otomatis hanya di kanal yang AI-nya aktif.',
      details: data.channels.length
        ? data.channels.map(c => ({ label: c.name, value: `${c.isActive ? 'Terhubung' : 'Nonaktif'} · ${c.aiEnabled ? 'AI membalas' : 'AI mati'}` }))
        : [{ label: 'Kanal', value: 'Belum ada' }],
      to: '/channels', action: 'Atur kanal',
    },
    {
      id: 'leadSource', x: 490, y: 28, tone: 'teal', icon: Link2, kind: 'Sumber lead', title: `${data.leadSources.active} link aktif`,
      on: data.leadSources.active > 0,
      description: 'Kata kunci dari link iklan yang dikenali otomatis.',
      details: [{ label: 'Link aktif', value: `${data.leadSources.active} dari ${data.leadSources.total}` }],
      to: '/lead-sources', action: 'Atur',
    },
    {
      id: 'schedule', x: 250, y: 160, tone: 'orange', icon: Clock, kind: 'Cek jadwal',
      title: !agent ? 'Belum ada AI Agent' : !agent.schedule.enabled ? 'Tanpa jadwal (24 jam)' : agent.schedule.activeNow ? 'Sedang jam kerja' : 'Di luar jam kerja',
      on: !!agent && (!agent.schedule.enabled || agent.schedule.activeNow),
      description: 'Di luar jam kerja, AI tidak membalas.',
      details: [{ label: 'Jadwal kerja', value: !agent ? '-' : agent.schedule.enabled ? 'Aktif' : 'Tidak dibatasi' }],
      to: agentUrl, action: agentAction,
    },
    {
      id: 'ai', x: 250, y: 300, tone: 'violet', icon: Bot, kind: 'AI Agent', title: agent?.name ?? 'Belum ada AI Agent',
      on: !!agent?.isActive, tags: agent ? [agent.model] : undefined,
      description: 'Membalas chat pelanggan.',
      details: agent ? [
        { label: 'Status', value: agent.isActive ? 'Aktif' : 'Nonaktif' },
        { label: 'Model', value: agent.model },
        { label: 'Dipakai di', value: agent.channels.length ? agent.channels.join(', ') : 'Belum dipakai kanal mana pun' },
        { label: 'Hemat token', value: SAVER[agent.tokenSaver] },
      ] : [],
      to: agentUrl, action: agentAction,
    },
    {
      id: 'routing', x: 490, y: 300, tone: 'pink', icon: Route, kind: 'Eskalasi', title: agent?.routing.escalation ? 'Alihkan ke admin' : 'Eskalasi mati',
      on: !!agent?.routing.escalation, tags: agent ? [`${agent.routing.rules} aturan`] : undefined,
      description: 'Routing dan pengalihan percakapan ke admin.',
      details: [
        { label: 'Eskalasi', value: agent?.routing.escalation ? 'Aktif' : 'Mati' },
        { label: 'Aturan', value: String(agent?.routing.rules ?? 0) },
      ],
      to: agentUrl, action: agentAction,
    },
    {
      id: 'followUp', x: 35, y: 460, tone: 'pink', icon: Repeat, kind: 'Follow-up',
      title: agent?.followUp.enabled ? `Aktif · ${agent.followUp.steps} tahap` : 'Mati', on: !!agent?.followUp.enabled,
      description: 'Pesan susulan otomatis kalau pelanggan belum membalas.',
      details: [
        { label: 'Status', value: agent?.followUp.enabled ? 'Aktif' : 'Mati' },
        { label: 'Tahap', value: String(agent?.followUp.steps ?? 0) },
      ],
      to: agentUrl, action: agentAction,
    },
    {
      id: 'pipeline', x: 250, y: 460, tone: 'blue', icon: KanbanSquare, kind: 'Pipeline CRM',
      title: pipeline ? (pipeline.autoCreateDeals ? 'Chat pertama jadi Lead' : 'Deal otomatis mati') : 'Belum ada pipeline',
      on: !!pipeline && (pipeline.autoCreateDeals || pipeline.autoMode !== 'MANUAL'),
      tags: pipeline ? [AUTO_MODE[pipeline.autoMode]] : undefined,
      description: 'Deal dibuat dan dipindah tahap otomatis dari isi chat.',
      details: data.pipelines.map(p => ({
        label: p.name,
        value: `${AUTO_MODE[p.autoMode]} · ${p.autoCreateDeals ? 'deal otomatis' : 'deal manual'} · ${p.lostAfterDays > 0 ? `batal setelah ${p.lostAfterDays} hari diam` : 'tanpa batal otomatis'}`,
      })),
      to: '/pipeline', action: 'Atur',
    },
    {
      id: 'payment', x: 465, y: 460, tone: 'teal', icon: ReceiptText, kind: 'Bukti bayar',
      title: pipeline?.paymentProof ? 'Jadi saran closing' : 'Mati', on: !!pipeline?.paymentProof,
      description: 'AI membaca bukti bayar yang dikirim pelanggan.',
      details: data.pipelines.map(p => ({ label: p.name, value: p.paymentProof ? 'Aktif' : 'Mati' })),
      to: '/pipeline', action: 'Atur',
    },
    {
      id: 'broadcast', x: 250, y: 572, tone: 'orange', icon: Megaphone, kind: 'Broadcast',
      title: `${bc.running} berjalan · ${bc.scheduled} terjadwal`, on: bc.running + bc.scheduled > 0,
      description: 'Pesan massal terjadwal. Berjalan terpisah dari alur chat masuk.',
      details: [
        { label: 'Berjalan', value: `${bc.running} campaign` },
        { label: 'Terjadwal', value: `${bc.scheduled} campaign` },
        { label: 'Dijeda', value: `${bc.paused} campaign` },
        { label: 'Draft', value: `${bc.draft} campaign` },
      ],
      to: '/broadcasts', action: 'Buka',
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Halaman                                                             */
/* ------------------------------------------------------------------ */

/** Pusat kontrol otomasi, ditampilkan sebagai alur kerja: klik node untuk melihat detail dan mengaturnya. */
export default function AutomationPage() {
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['automation-overview'],
    queryFn: () => api.get<{ data: Overview }>('/automation/overview').then(r => r.data.data),
    refetchInterval: 60_000,
  });
  const [agentId, setAgentId] = useState('');
  const [selectedId, setSelectedId] = useState<NodeId | null>(null);
  const [zoom, setZoom] = useState(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [layout, setLayout] = useState<Layout>(loadLayout);
  const layoutRef = useRef(layout);
  const hasData = !!data;

  // Mulai dengan alur berada di tengah layar.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [hasData]);

  const agent = data?.agents.find(a => a.id === agentId) ?? data?.agents.find(a => a.isActive) ?? data?.agents[0];
  const nodes = data ? buildNodes(data, agent) : [];
  const on = Object.fromEntries(nodes.map(n => [n.id, n.on])) as Record<NodeId, boolean>;
  const selected = nodes.find(n => n.id === selectedId);

  const defaults = Object.fromEntries(nodes.map(n => [n.id, { x: n.x + OFFSET_X, y: n.y }])) as Record<PosId, Point>;
  defaults.silent = { x: 490 + OFFSET_X, y: 188 };
  const posOf = (id: PosId) => layout[id] ?? defaults[id];
  const boxOf = (id: PosId) => ({ ...posOf(id), ...(id === 'silent' ? PILL : NODE) });
  const moveNode = (id: PosId, p: Point) => {
    const size = id === 'silent' ? PILL : NODE;
    const next = {
      ...layoutRef.current,
      [id]: {
        x: Math.min(CANVAS.w - size.w, Math.max(0, p.x)),
        y: Math.min(CANVAS.h - size.h, Math.max(0, p.y)),
      },
    };
    layoutRef.current = next;
    setLayout(next);
  };
  const saveLayout = () => {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layoutRef.current)); } catch { /* penyimpanan penuh/diblokir */ }
  };
  const resetLayout = () => {
    layoutRef.current = {};
    setLayout({});
    saveLayout();
  };
  const edges = data
    ? EDGES.map(e => ({ ...e, ...connect(boxOf(e.from), boxOf(e.to)), on: e.active(on) }))
    : [];
  const changeZoom = (step: number) => setZoom(z => Math.min(1.5, Math.max(0.5, Math.round((z + step) * 10) / 10)));

  // Geser canvas dengan menyeret area kosong (layar sentuh memakai scroll bawaan).
  const startDrag = (e: React.PointerEvent) => {
    const el = scrollRef.current;
    if (!el || e.pointerType !== 'mouse' || (e.target as HTMLElement).closest('[data-node]')) return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    el.setPointerCapture(e.pointerId);
  };
  const moveDrag = (e: React.PointerEvent) => {
    const el = scrollRef.current;
    if (!el || !drag.current) return;
    el.scrollLeft = drag.current.left - (e.clientX - drag.current.x);
    el.scrollTop = drag.current.top - (e.clientY - drag.current.y);
  };
  const endDrag = () => { drag.current = null; };

  return (
    <div className="flex h-full flex-col gap-3 bg-gray-50 p-3 lg:p-4">
      {/* Bar atas */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-sm font-semibold text-gray-900">Automation</h1>
          {data && data.agents.length > 0 && (
            <>
              <ChevronRight className="h-4 w-4 text-gray-300" />
              <select
                value={agent?.id}
                onChange={e => setAgentId(e.target.value)}
                aria-label="Pilih AI Agent"
                className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800 focus:outline-none focus:ring-1 focus:ring-primary/30"
              >
                {data.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
        <button onClick={resetLayout} title="Kembalikan posisi kartu" className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50">
          <RotateCcw className="h-3.5 w-3.5" />
          Rapikan
        </button>
        <button onClick={() => refetch()} className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50">
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
          Muat ulang
        </button>
        </div>
      </div>

      {isLoading && <div className="py-16"><Spinner className="mx-auto h-6 w-6 text-primary" /></div>}
      {isError && !data && (
        <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm">
          <p className="font-semibold text-red-600">Gagal memuat data otomasi.</p>
          <p className="mt-1 text-gray-600">Kalau backend baru diperbarui, build ulang dan restart backend, lalu muat ulang halaman.</p>
          <button onClick={() => refetch()} className="mt-3 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">Coba lagi</button>
        </div>
      )}

      {data && (
        <div className="relative flex min-h-0 flex-1 gap-3">
          <div className="relative min-w-0 flex-1 overflow-hidden rounded-2xl border border-gray-200 bg-white">
            <div
              ref={scrollRef}
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="h-full cursor-grab select-none overflow-auto scrollbar-thin active:cursor-grabbing"
              style={{ backgroundImage: 'radial-gradient(#d7dbe3 1px, transparent 1px)', backgroundSize: '16px 16px' }}
            >
              <div className="mx-auto pb-16 pt-12" style={{ width: CANVAS.w * zoom }}>
                <div className="relative" style={{ height: CANVAS.h * zoom }}>
                  <div className="absolute left-0 top-0 origin-top-left" style={{ width: CANVAS.w, height: CANVAS.h, transform: `scale(${zoom})` }}>
                    <svg width={CANVAS.w} height={CANVAS.h} className="absolute inset-0" fill="none">
                      {/* Jalur aktif digambar terakhir supaya tidak tertutup jalur mati. */}
                      {[...edges].sort((a, b) => Number(a.on) - Number(b.on)).map(e => (
                        <path key={`${e.from}-${e.to}`} d={e.d} strokeWidth={1.5} stroke={e.on ? '#f59e42' : '#d4d8e0'} />
                      ))}
                    </svg>
                    {edges.map(e => e.label && <EdgeLabel key={e.label} x={e.at.x} y={e.at.y}>{e.label}</EdgeLabel>)}
                    <SilentPill pos={posOf('silent')} zoom={zoom} onMove={p => moveNode('silent', p)} onDrop={saveLayout} />
                    {nodes.map(n => (
                      <NodeCard
                        key={n.id}
                        node={n}
                        selected={n.id === selectedId}
                        onSelect={() => setSelectedId(n.id)}
                        pos={posOf(n.id)}
                        zoom={zoom}
                        onMove={p => moveNode(n.id, p)}
                        onDrop={saveLayout}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="absolute right-3 top-3 flex items-center gap-1 rounded-full border border-gray-200 bg-white p-1 text-xs text-gray-700 shadow-sm">
              <button onClick={() => changeZoom(-0.1)} aria-label="Perkecil" className="rounded-full p-1.5 hover:bg-gray-100"><Minus className="h-3.5 w-3.5" /></button>
              <button onClick={() => setZoom(1)} title="Kembali ke 100%" className="w-10 text-center">{Math.round(zoom * 100)}%</button>
              <button onClick={() => changeZoom(0.1)} aria-label="Perbesar" className="rounded-full p-1.5 hover:bg-gray-100"><Plus className="h-3.5 w-3.5" /></button>
            </div>

            <div className="absolute bottom-3 left-1/2 flex w-max max-w-[95%] -translate-x-1/2 items-center gap-4 overflow-x-auto rounded-full border border-gray-200 bg-white px-4 py-2 text-xs text-gray-500 shadow-md">
              <span className="whitespace-nowrap font-medium text-gray-700">24 jam</span>
              {([
                ['Balasan AI', data.last24h.aiReplies],
                ['Follow-up', data.last24h.followUps],
                ['Deal dipindah', data.last24h.stageMoves],
                ['Analisis AI', data.last24h.pipelineReads],
                ['Bukti bayar', data.last24h.paymentProofs],
              ] as const).map(([label, value]) => (
                <span key={label} className="whitespace-nowrap">{label} <b className="text-gray-900">{value.toLocaleString('id-ID')}</b></span>
              ))}
            </div>
          </div>

          {/* Panel detail: di layar kecil muncul menimpa canvas. */}
          {selected && (
            <aside className="absolute inset-x-0 bottom-0 z-10 max-h-[70%] overflow-y-auto scrollbar-thin rounded-2xl border border-gray-200 bg-white p-4 shadow-xl lg:static lg:max-h-none lg:w-[280px] lg:flex-shrink-0 lg:shadow-none">
              <div className="flex items-center gap-2">
                <span className={`flex h-7 w-7 items-center justify-center rounded-full text-white ${TONES[selected.tone].icon}`}><selected.icon className="h-4 w-4" /></span>
                <h2 className="flex-1 text-sm font-semibold text-gray-900">{selected.kind}</h2>
                <button onClick={() => setSelectedId(null)} aria-label="Tutup" className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"><X className="h-4 w-4" /></button>
              </div>
              <p className="mt-3 rounded-xl border border-gray-200 px-3 py-2 text-sm text-gray-800">{selected.title}</p>
              <p className="mt-2 text-xs text-gray-500">{selected.description}</p>
              <dl className="mt-4 space-y-2">
                {selected.details.map((d, i) => (
                  <div key={i} className="rounded-xl border border-gray-200 px-3 py-2">
                    <dt className="text-xs font-semibold text-gray-800">{d.label}</dt>
                    <dd className="mt-1 break-words rounded-lg bg-gray-50 px-2 py-1 text-xs text-gray-600">{d.value}</dd>
                  </div>
                ))}
              </dl>
              <Link to={selected.to} className="mt-4 flex items-center justify-center gap-1.5 rounded-full border border-gray-200 py-2 text-sm font-medium text-primary hover:bg-gray-50">
                {selected.action}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
