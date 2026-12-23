import { ArrowLeft, Save, FlaskConical, CheckCircle2, Loader2 } from 'lucide-react';
import { Spinner } from '../components/ui/index';
import { Tab } from './ai-agent-editor/types';
import { useAgentEditor } from './ai-agent-editor/useAgentEditor';
import ConfigTab from './ai-agent-editor/ConfigTab';
import KnowledgeTab from './ai-agent-editor/KnowledgeTab';
import TestTab from './ai-agent-editor/TestTab';
import FollowUpTab from './ai-agent-editor/FollowUpTab';
import ScheduleTab from './ai-agent-editor/ScheduleTab';
import TokenSaverTab from './ai-agent-editor/TokenSaverTab';
import RoutingTab from './ai-agent-editor/RoutingTab';
import EvaluationTab from './ai-agent-editor/EvaluationTab';
import PlaceholderTabs from './ai-agent-editor/PlaceholderTabs';
import OrchestrationTab from './ai-agent-editor/OrchestrationTab';

export default function AIAgentEditorPage() {
  const ed = useAgentEditor();
  const { navigate, isEdit, tab, setTab, form, savedFlash, loadingAgent, handleCancel, saveMutation, handleSave, navItems } = ed;

  if (isEdit && loadingAgent) {
    return (
      <div className="h-full flex items-center justify-center">
        <Spinner className="w-8 h-8 text-primary" />
      </div>
    );
  }

  const current = navItems.find(item => item.id === tab);

  return (
  <div className="flex h-full flex-col bg-white">
    {/* Header */}
    <div className="flex flex-shrink-0 items-center justify-between gap-4 border-b border-gray-200 px-4 py-3 lg:px-5">
      <div className="flex min-w-0 items-center gap-3">
        <button
          onClick={() => navigate('/ai-agents')}
          aria-label="Kembali ke AI Agents"
          className="rounded-lg p-1.5 text-gray-500 transition hover:bg-gray-100 hover:text-gray-900"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <h1 className="truncate text-base font-bold text-gray-900">
          {isEdit ? form.name || 'AI Agent' : 'Buat AI Agent baru'}
        </h1>
        {savedFlash && (
          <span className="inline-flex flex-shrink-0 items-center gap-1.5 text-xs font-medium text-green-700">
            <CheckCircle2 className="h-4 w-4" /> Tersimpan
          </span>
        )}
      </div>
      <button
        onClick={() => setTab('test')}
        className="gradient-btn flex-shrink-0 rounded-lg px-3 py-2 text-xs"
      >
        <FlaskConical className="h-3.5 w-3.5" /> Uji Agent
      </button>
    </div>

    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      {/* Menu pengaturan: kolom kiri di desktop, baris geser di layar kecil */}
      <nav
        aria-label="Pengaturan AI Agent"
        className="flex flex-shrink-0 gap-1 overflow-x-auto border-b border-gray-200 bg-gray-50 p-2 scrollbar-thin lg:w-60 lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r lg:py-3"
      >
        {navItems.map(item => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-left text-[13px] transition ${
                active ? 'bg-primary/10 font-semibold text-primary' : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
              }`}
            >
              <item.icon className="h-4 w-4 flex-shrink-0" />
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Konten */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex-shrink-0 border-b border-gray-200 px-4 py-3 lg:px-6">
          <h2 className="text-sm font-bold text-gray-900">{current?.label ?? 'Uji Agent'}</h2>
          <p className="mt-0.5 text-xs text-gray-500">{current?.hint ?? 'Coba jawaban AI sebelum dipakai melayani pelanggan'}</p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className={`px-4 py-5 lg:px-6 ${tab === 'knowledge' ? 'max-w-none' : tab === 'evaluation' ? 'max-w-7xl' : 'max-w-4xl'}`}>
            <PlaceholderTabs tab={tab} />
            {tab === 'config' && <ConfigTab ed={ed} />}
            {tab === 'followup' && <FollowUpTab ed={ed} />}
            {tab === 'schedule' && <ScheduleTab ed={ed} />}
            {tab === 'tokens' && <TokenSaverTab ed={ed} />}
            {tab === 'routing' && <RoutingTab ed={ed} />}
            {tab === 'orchestration' && <OrchestrationTab ed={ed} />}
            {tab === 'evaluation' && <EvaluationTab ed={ed} />}
            {tab === 'knowledge' && <KnowledgeTab ed={ed} />}
            {tab === 'test' && <TestTab ed={ed} />}
          </div>
        </div>
      </div>
    </div>

    {/* Bar bawah */}
    <div className="flex items-center justify-end gap-3 flex-shrink-0 border-t border-gray-200 bg-white px-4 py-3 lg:px-6">
      <button
        onClick={handleCancel}
        disabled={saveMutation.isPending}
        className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-600 transition hover:bg-gray-50 disabled:opacity-50"
      >
        Batalkan edit
      </button>
      <button
        onClick={handleSave}
        disabled={saveMutation.isPending}
        className="gradient-btn rounded-lg px-5 py-2 text-sm disabled:opacity-50"
      >
        {saveMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        {isEdit ? 'Simpan' : 'Buat Agent'}
      </button>
    </div>
  </div>
  );
}

