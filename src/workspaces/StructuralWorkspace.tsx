import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Box,
  Building2,
  Calculator,
  Check,
  FileText,
  FolderKanban,
  GitBranch,
  Layers,
  LayoutDashboard,
  UploadCloud,
  Wrench,
} from 'lucide-react';
import {
  fetchCoordinationState,
  fetchCostRates,
  fetchDashboard,
  fetchRevisionElements,
  fetchRevisions,
  markNotificationRead,
  publishToCoordination,
  type DashboardResponse,
} from '../lib/api';
import type { BimElement, CoordinationClash, CostRateItem, ModelRevision } from '../types/bim';
import { BimViewport3D } from '../components/BimViewport3D';
import { ElementPropertiesPanel } from '../components/ElementPropertiesPanel';
import { ProjectManagerPanel } from '../components/ProjectManagerPanel';
import { IfcUploadPanel } from '../components/IfcUploadPanel';
import { StructEngineeringPanel } from '../components/StructEngineeringPanel';
import { StructAnalysisPanel } from '../components/StructAnalysisPanel';
import { StructClashSolutionsPanel } from '../components/StructClashSolutionsPanel';
import { QuantityCostPanel } from '../components/QuantityCostPanel';
import { AiAssistantPanel } from '../components/AiAssistantPanel';
import { ReportsPanel } from '../components/ReportsPanel';

export type StructTab =
  | 'dashboard'
  | 'projects'
  | 'upload'
  | 'viewer'
  | 'engineering'
  | 'analysis'
  | 'qto_cost'
  | 'clashes'
  | 'ai'
  | 'reports';

interface StructuralWorkspaceProps {
  activeTab: StructTab;
  onChangeTab: (tab: StructTab) => void;
  onNavigateCoordination: () => void;
}

export const StructuralWorkspace: React.FC<StructuralWorkspaceProps> = ({
  activeTab,
  onChangeTab,
  onNavigateCoordination,
}) => {
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [revisions, setRevisions] = useState<ModelRevision[]>([]);
  const [activeRevision, setActiveRevision] = useState<ModelRevision | null>(null);
  const [elements, setElements] = useState<BimElement[]>([]);
  const [selectedElement, setSelectedElement] = useState<BimElement | null>(null);
  const [activeStorey, setActiveStorey] = useState<string>('ALL');
  const [costRates, setCostRates] = useState<CostRateItem[]>([]);
  const [clashes, setClashes] = useState<CoordinationClash[]>([]);
  const [analysisSummary, setAnalysisSummary] = useState<Array<{ label: string; value: string }>>([]);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  const loadDashboard = async (keepSelectedId?: string) => {
    const [data, coord] = await Promise.all([
      fetchDashboard('structural'),
      fetchCoordinationState().catch(() => null),
    ]);
    setDashboard(data);
    if (coord) setClashes(coord.clashes);

    const targetId =
      keepSelectedId ||
      selectedProjectId ||
      data.projects.find((p) => p.latestRevisionId)?.id ||
      data.projects[0]?.id ||
      '';
    if (targetId && targetId !== selectedProjectId) {
      setSelectedProjectId(targetId);
    }
    return data;
  };

  useEffect(() => {
    loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedProjectId) return;
    fetchRevisions(selectedProjectId).then((revs) => {
      setRevisions(revs);
      const firstRev = revs[0] || null;
      if (firstRev) {
        loadRevision(firstRev.id);
      } else {
        setActiveRevision(null);
        setElements([]);
        setSelectedElement(null);
      }
    });
    fetchCostRates(selectedProjectId).then(setCostRates).catch(() => setCostRates([]));
  }, [selectedProjectId]);

  useEffect(() => {
    if (activeTab === 'reports' && selectedProjectId) {
      fetchCostRates(selectedProjectId).then(setCostRates).catch(() => {});
    }
  }, [activeTab, selectedProjectId]);

  const loadRevision = async (revId: string) => {
    const data = await fetchRevisionElements(revId);
    setActiveRevision(data.revision);
    setElements(data.elements);
    setSelectedElement(null);
    setActiveStorey('ALL');
  };

  const activeProject =
    dashboard?.projects.find((p) => p.id === selectedProjectId) || null;

  const handleOpenCoordination = async () => {
    if (activeRevision) {
      setPublishing(true);
      try {
        await publishToCoordination(activeRevision.id);
        setSyncNotice(
          `Published ${activeProject?.name} (v${activeRevision.version}) to Model Coordination.`,
        );
      } finally {
        setPublishing(false);
      }
    }
    onNavigateCoordination();
  };

  const navItems: Array<{ id: StructTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'projects', label: 'Projects', icon: <FolderKanban className="w-4 h-4" /> },
    { id: 'upload', label: 'Generate / Upload IFC', icon: <UploadCloud className="w-4 h-4" /> },
    { id: 'viewer', label: '3D Structural Viewer', icon: <Box className="w-4 h-4" /> },
    { id: 'engineering', label: 'Engineering Workspace', icon: <Wrench className="w-4 h-4" /> },
    { id: 'analysis', label: 'Structural Analysis', icon: <Activity className="w-4 h-4" /> },
    { id: 'qto_cost', label: 'Quantity & Cost', icon: <Calculator className="w-4 h-4" /> },
    {
      id: 'clashes',
      label: 'AI Clash Solutions',
      icon: <AlertTriangle className="w-4 h-4" />,
      badge: clashes.filter((c) => c.status === 'Unresolved' || c.status === 'In Review').length,
    },
    { id: 'ai', label: 'AI Assistant', icon: <Bot className="w-4 h-4" /> },
    { id: 'reports', label: 'Reports', icon: <FileText className="w-4 h-4" /> },
  ];

  const clashSummary = dashboard?.stats.clashSummary || {
    total: clashes.length,
    unresolved: clashes.filter((c) => c.status === 'Unresolved' || c.status === 'In Review').length,
    resolved: clashes.filter((c) => c.status === 'Resolved' || c.status === 'Approved Solution').length,
    aiSolutions: clashes.filter((c) => Boolean(c.aiRecommendation)).length,
  };

  return (
    <div className="flex flex-1 min-h-[calc(100vh-57px)]">
      {/* Left Structural Workspace Sidebar */}
      <aside className="w-60 shrink-0 bg-white border-r border-slate-200 flex flex-col justify-between p-4">
        <div className="space-y-5">
          <div>
            <div className="text-xs font-medium text-amber-700">Structural BIM</div>
            <div className="mt-2">
              <label className="block text-[11px] text-slate-500 mb-1">Active Project</label>
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="w-full text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 focus:outline-none focus:border-amber-600"
              >
                {(dashboard?.projects || []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            {activeRevision && (
              <div className="mt-2 text-[11px] text-slate-500 flex items-center gap-1.5">
                <GitBranch className="w-3 h-3" />
                <span className="font-mono">
                  v{activeRevision.version} · {activeRevision.schemaVersion} · {activeRevision.elementCount} el
                </span>
              </div>
            )}
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {item.icon}
                    <span>{item.label}</span>
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span
                      className={`font-mono text-[11px] ${
                        active ? 'text-amber-100' : 'text-rose-600 font-semibold'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Dedicated Model Coordination Connection */}
        <div className="pt-4 border-t border-slate-200 space-y-2">
          <button
            type="button"
            disabled={publishing}
            onClick={handleOpenCoordination}
            className="w-full px-3 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Layers className="w-4 h-4" />
            <span>{publishing ? 'Syncing Model...' : 'Model Coordination'}</span>
          </button>
          <p className="text-[11px] text-slate-500 leading-snug">
            Publishes current structural model, units & revision to Coordination and pulls clash updates.
          </p>
        </div>
      </aside>

      {/* Main Content Canvas */}
      <main className="flex-1 p-6 lg:p-8 overflow-y-auto bg-slate-50">
        {syncNotice && (
          <div className="mb-4 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 text-xs text-amber-900 flex items-center justify-between">
            <span>{syncNotice}</span>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="text-amber-700 hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'dashboard' && dashboard && (
          <div className="space-y-6 max-w-7xl">
            <div>
              <h1 className="font-display text-2xl font-semibold text-slate-900">
                Structural Engineering BIM Dashboard
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Independent structural framing modeling, engineering calculation checks, quantity takeoff, and AI clash resolution review.
              </p>
            </div>

            {/* 9 Structural KPI Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Structural Projects</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">
                  {dashboard.stats.totalProjects}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Active Projects</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-amber-600 mt-1">
                  {dashboard.stats.activeProjects}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Completed Projects</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-700 mt-1">
                  {dashboard.stats.completedProjects}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Uploaded Struct Models</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">
                  {dashboard.stats.totalModels}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Structural Elements</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">
                  {dashboard.stats.totalElements}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Coordination Clashes</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">
                  {clashSummary.total}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Unresolved Clashes</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-rose-600 mt-1">
                  {clashSummary.unresolved}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">Resolved Clashes</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-700 mt-1">
                  {clashSummary.resolved}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs text-slate-500">AI Clash Solutions</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-amber-700 mt-1">
                  {clashSummary.aiSolutions}
                </div>
              </div>
            </div>

            {/* Quick Actions */}
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-700 mb-3">Quick Actions</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onChangeTab('projects')}
                  className="px-3.5 py-2 text-xs font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Create Structural Project
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTab('upload')}
                  className="px-3.5 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Generate / Upload Struct Model
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTab('viewer')}
                  className="px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Open 3D Viewer
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTab('analysis')}
                  className="px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Run Structural Analysis
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTab('clashes')}
                  className="px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  View AI Clash Solutions
                </button>
                <button
                  type="button"
                  onClick={handleOpenCoordination}
                  className="px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Open Model Coordination
                </button>
              </div>
            </div>

            {/* Recent Projects & Recent Uploads */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Recent Structural Projects
                  </h2>
                  <button
                    type="button"
                    onClick={() => onChangeTab('projects')}
                    className="text-xs text-amber-700 hover:underline cursor-pointer"
                  >
                    Manage All
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {dashboard.projects.map((p) => (
                    <div
                      key={p.id}
                      onClick={() => {
                        setSelectedProjectId(p.id);
                        onChangeTab('viewer');
                      }}
                      className="p-4 hover:bg-slate-50 cursor-pointer flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
                          <span className="font-medium text-sm text-slate-900 truncate">
                            {p.name}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-2">
                          <span className="capitalize">{p.status}</span>
                          <span aria-hidden="true">·</span>
                          <span>{p.location}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{p.floors} levels</span>
                        </div>
                      </div>
                      <div className="text-right text-xs font-mono tabular-nums text-slate-700 shrink-0">
                        {p.elementCount || 0} members
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Recent Structural Uploads
                  </h2>
                  <button
                    type="button"
                    onClick={() => onChangeTab('upload')}
                    className="text-xs text-amber-700 hover:underline cursor-pointer"
                  >
                    Upload IFC
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {dashboard.recentUploads.map((u) => (
                    <div key={u.id} className="p-4 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {u.fileName}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {u.projectName} · <span className="font-mono">v{u.version}</span> ·{' '}
                          {u.schemaVersion}
                        </div>
                      </div>
                      <div className="text-right text-xs font-mono tabular-nums text-slate-600 shrink-0">
                        {u.elementCount} el
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Activities & Notifications */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200">
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Recent Structural Activities
                  </h2>
                </div>
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {dashboard.activities.map((a) => (
                    <div key={a.id} className="p-3.5 text-xs">
                      <div className="font-medium text-slate-900">{a.title}</div>
                      <div className="text-slate-600 mt-0.5">{a.detail}</div>
                      <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                        {new Date(a.createdAt).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
                  <Bell className="w-4 h-4 text-slate-500" />
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Engineering Notifications
                  </h2>
                </div>
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {dashboard.notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`p-3.5 text-xs flex items-start justify-between gap-3 ${
                        n.read ? 'opacity-65' : ''
                      }`}
                    >
                      <div>
                        <div className="font-semibold text-slate-900">{n.title}</div>
                        <div className="text-slate-600 mt-0.5">{n.message}</div>
                      </div>
                      {!n.read && (
                        <button
                          type="button"
                          onClick={async () => {
                            await markNotificationRead(n.id);
                            loadDashboard(selectedProjectId);
                          }}
                          className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer"
                          title="Mark as read"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'projects' && dashboard && (
          <div className="max-w-7xl">
            <ProjectManagerPanel
              discipline="structural"
              projects={dashboard.projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={(id) => setSelectedProjectId(id)}
              onRefresh={() => loadDashboard(selectedProjectId).then(() => undefined)}
            />
          </div>
        )}

        {activeTab === 'upload' && (
          <div className="max-w-7xl">
            <IfcUploadPanel
              discipline="structural"
              project={activeProject}
              revisions={revisions}
              activeRevisionId={activeRevision?.id || null}
              onSelectRevision={loadRevision}
              onUploaded={async (rev) => {
                await loadDashboard(selectedProjectId);
                const revs = await fetchRevisions(selectedProjectId);
                setRevisions(revs);
                await loadRevision(rev.id);
              }}
              onOpenViewer={() => onChangeTab('viewer')}
              onOpenCoordination={handleOpenCoordination}
            />
          </div>
        )}

        {activeTab === 'viewer' && (
          <div className="grid grid-cols-1 xl:grid-cols-4 gap-5 h-[calc(100vh-115px)] min-h-[600px]">
            <div className="xl:col-span-3 h-full">
              <BimViewport3D
                mode="structural"
                elements={elements}
                selectedElementId={selectedElement?.id || null}
                onSelectElement={setSelectedElement}
                activeStorey={activeStorey}
                onChangeStorey={setActiveStorey}
                storeys={activeRevision?.storeys || []}
              />
            </div>
            <div className="xl:col-span-1 h-full overflow-hidden">
              <ElementPropertiesPanel
                element={selectedElement}
                discipline="structural"
                units={activeProject?.units || 'meters'}
              />
            </div>
          </div>
        )}

        {activeTab === 'engineering' && (
          <div className="max-w-7xl grid grid-cols-1 xl:grid-cols-4 gap-6">
            <div className="xl:col-span-3">
              <StructEngineeringPanel
                revision={activeRevision}
                elements={elements}
                selectedElementId={selectedElement?.id || null}
                onSelectElement={setSelectedElement}
              />
            </div>
            <div className="xl:col-span-1">
              <ElementPropertiesPanel
                element={selectedElement}
                discipline="structural"
                units={activeProject?.units || 'meters'}
              />
            </div>
          </div>
        )}

        {activeTab === 'analysis' && (
          <div className="max-w-7xl">
            <StructAnalysisPanel
              elements={elements}
              selectedElement={selectedElement}
              onSelectElement={setSelectedElement}
              onAnalysisUpdated={setAnalysisSummary}
            />
          </div>
        )}

        {activeTab === 'qto_cost' && (
          <div className="max-w-7xl">
            <QuantityCostPanel
              discipline="structural"
              project={activeProject}
              revision={activeRevision}
              elements={elements}
              onCurrencyChanged={() => loadDashboard(selectedProjectId).then(() => undefined)}
            />
          </div>
        )}

        {activeTab === 'clashes' && (
          <div className="max-w-7xl">
            <StructClashSolutionsPanel
              clashes={clashes}
              onRefresh={() => loadDashboard(selectedProjectId).then(() => undefined)}
              onNavigateCoordination={onNavigateCoordination}
            />
          </div>
        )}

        {activeTab === 'ai' && (
          <div className="max-w-5xl">
            <AiAssistantPanel
              discipline="structural"
              project={activeProject}
              revision={activeRevision}
              selectedElement={selectedElement}
            />
          </div>
        )}

        {activeTab === 'reports' && (
          <div className="max-w-7xl">
            <ReportsPanel
              discipline="structural"
              project={activeProject}
              revision={activeRevision}
              revisions={revisions}
              elements={elements}
              costRates={costRates}
              clashes={clashes}
              analysisSummary={analysisSummary}
            />
          </div>
        )}
      </main>
    </div>
  );
};
