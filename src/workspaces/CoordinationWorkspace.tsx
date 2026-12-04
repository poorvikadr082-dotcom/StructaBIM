import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Combine,
  Layers,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  analyzeClashesWithAi,
  combineModelsAndDetectClashes,
  fetchCoordinationState,
  fetchDashboard,
  fetchRevisions,
  type CoordinationStateResponse,
} from '../lib/api';
import type { BimElement, BimProject, CoordinationClash, ModelRevision } from '../types/bim';
import { BimViewport3D } from '../components/BimViewport3D';

interface CoordinationWorkspaceProps {
  onOpenArchitectural: () => void;
  onOpenStructural: () => void;
  onOpenStructuralClashes: () => void;
}

export const CoordinationWorkspace: React.FC<CoordinationWorkspaceProps> = ({
  onOpenArchitectural,
  onOpenStructural,
  onOpenStructuralClashes,
}) => {
  const [state, setState] = useState<CoordinationStateResponse | null>(null);
  const [archProjects, setArchProjects] = useState<BimProject[]>([]);
  const [structProjects, setStructProjects] = useState<BimProject[]>([]);
  const [selectedArchProjectId, setSelectedArchProjectId] = useState<string>('');
  const [selectedStructProjectId, setSelectedStructProjectId] = useState<string>('');
  const [archRevisions, setArchRevisions] = useState<ModelRevision[]>([]);
  const [structRevisions, setStructRevisions] = useState<ModelRevision[]>([]);
  const [selectedArchRevId, setSelectedArchRevId] = useState<string>('');
  const [selectedStructRevId, setSelectedStructRevId] = useState<string>('');

  const [selectedElement, setSelectedElement] = useState<BimElement | null>(null);
  const [focusClash, setFocusClash] = useState<CoordinationClash | null>(null);
  const [activeStorey, setActiveStorey] = useState<string>('ALL');
  const [busyAction, setBusyAction] = useState<'combine' | 'ai' | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(null);
  const [combineSummary, setCombineSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadState = async (preserveFocus = false) => {
    const data = await fetchCoordinationState();
    setState(data);
    if (data.clashes.length > 0 && (!focusClash || !preserveFocus)) {
      setFocusClash(data.clashes[0]);
    } else if (data.clashes.length === 0) {
      setFocusClash(null);
    }
    return data;
  };

  useEffect(() => {
    Promise.all([
      loadState(),
      fetchDashboard('architectural'),
      fetchDashboard('structural'),
    ]).then(([coord, archDash, structDash]) => {
      setArchProjects(archDash.projects);
      setStructProjects(structDash.projects);

      const initialArchProjId =
        coord.archSnapshot?.projectId ||
        archDash.projects.find((p) => p.latestRevisionId)?.id ||
        archDash.projects[0]?.id ||
        '';
      const initialStructProjId =
        coord.structSnapshot?.projectId ||
        structDash.projects.find((p) => p.latestRevisionId)?.id ||
        structDash.projects[0]?.id ||
        '';

      setSelectedArchProjectId(initialArchProjId);
      setSelectedStructProjectId(initialStructProjId);

      if (coord.archSnapshot?.revisionId) {
        setSelectedArchRevId(coord.archSnapshot.revisionId);
      }
      if (coord.structSnapshot?.revisionId) {
        setSelectedStructRevId(coord.structSnapshot.revisionId);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedArchProjectId) {
      setArchRevisions([]);
      return;
    }
    fetchRevisions(selectedArchProjectId).then((revs) => {
      setArchRevisions(revs);
      setSelectedArchRevId((prev) =>
        revs.some((r) => r.id === prev) ? prev : revs[0]?.id || '',
      );
    });
  }, [selectedArchProjectId]);

  useEffect(() => {
    if (!selectedStructProjectId) {
      setStructRevisions([]);
      return;
    }
    fetchRevisions(selectedStructProjectId).then((revs) => {
      setStructRevisions(revs);
      setSelectedStructRevId((prev) =>
        revs.some((r) => r.id === prev) ? prev : revs[0]?.id || '',
      );
    });
  }, [selectedStructProjectId]);

  const mergedStoreys = useMemo(() => {
    const map = new Map<string, number>();
    [...(state?.archElements || []), ...(state?.structElements || [])].forEach((el) => {
      if (!map.has(el.storey)) map.set(el.storey, el.elevation);
    });
    return Array.from(map.entries())
      .map(([name, elevation]) => ({ name, elevation }))
      .sort((a, b) => a.elevation - b.elevation);
  }, [state]);

  const handleCombineAndDetect = async () => {
    if (!selectedArchRevId || !selectedStructRevId) {
      setError('Select both an Architectural model revision and a Structural model revision to combine.');
      return;
    }
    setBusyAction('combine');
    setError(null);
    setCombineSummary(null);
    try {
      const result = await combineModelsAndDetectClashes({
        archRevisionId: selectedArchRevId,
        structRevisionId: selectedStructRevId,
      });
      const updated = await loadState(false);
      setActiveStorey('ALL');
      setSelectedElement(null);
      setCombineSummary(
        `Combined ${updated.archSnapshot?.projectName || 'Architectural'} (v${
          updated.archSnapshot?.version || 1
        }) + ${updated.structSnapshot?.projectName || 'Structural'} (v${
          updated.structSnapshot?.version || 1
        }): ${result.clashes.length} geometric clash(es) identified.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to combine models and identify clashes.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateAiSolutions = async () => {
    const pending = (state?.clashes || []).filter(
      (c) => !c.aiRecommendation || c.aiRecommendation.trim().length === 0,
    );
    if (pending.length === 0) {
      return;
    }

    setBusyAction('ai');
    setError(null);
    try {
      for (let i = 0; i < pending.length; i += 1) {
        if (i > 0) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        setBatchProgress({ current: i + 1, total: pending.length });
        try {
          await analyzeClashesWithAi(pending[i].id, false);
          await loadState(true);
        } catch {
          // Continue sequentially without exposing raw JSON errors
        }
      }
    } finally {
      setBatchProgress(null);
      setBusyAction(null);
    }
  };

  const clashes = state?.clashes || [];
  const unresolvedCount = clashes.filter(
    (c) => c.status === 'Unresolved' || c.status === 'In Review',
  ).length;

  return (
    <div className="flex-1 bg-slate-50 p-6 lg:p-8 overflow-y-auto">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header & Actions */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <Layers className="w-3.5 h-3.5 text-slate-700" />
              <span>Federated Multi-Discipline Model Coordination</span>
            </div>
            <h1 className="font-display text-2xl font-semibold text-slate-900 mt-0.5">
              Combine Models & Identify Clashes
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">
              Select an independently generated or uploaded Architectural model and Structural model below, combine them in 3D, and detect geometric clashes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null || !selectedArchRevId || !selectedStructRevId}
              onClick={handleCombineAndDetect}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Combine className={`w-3.5 h-3.5 ${busyAction === 'combine' ? 'animate-spin' : ''}`} />
              <span>
                {busyAction === 'combine'
                  ? 'Combining Models & Detecting Clashes...'
                  : 'Combine Models & Identify Clashes'}
              </span>
            </button>
            <button
              type="button"
              disabled={busyAction !== null || clashes.length === 0}
              onClick={handleGenerateAiSolutions}
              className="px-4 py-2 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {batchProgress
                  ? `Generating ${batchProgress.current} of ${batchProgress.total}...`
                  : 'Generate AI Clash Solutions'}
              </span>
            </button>
          </div>
        </div>

        {combineSummary && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-900 flex items-center justify-between gap-3">
            <span>{combineSummary}</span>
            <button
              type="button"
              onClick={() => setCombineSummary(null)}
              className="text-emerald-700 hover:underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-xs text-rose-800">
            {error}
          </div>
        )}

        {/* Independent Discipline Model Selectors + Published Snapshot Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-blue-700">1. Architectural BIM Model Source</div>
                <div className="text-slate-500 mt-0.5">
                  Select project & revision to combine into federated scene
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenArchitectural}
                className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg whitespace-nowrap cursor-pointer"
              >
                Open Architectural
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-500">Architectural Project</span>
                <select
                  value={selectedArchProjectId}
                  onChange={(e) => setSelectedArchProjectId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 bg-white"
                >
                  {archProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-500">Revision</span>
                <select
                  value={selectedArchRevId}
                  onChange={(e) => setSelectedArchRevId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono text-slate-900 bg-white"
                >
                  {archRevisions.length === 0 ? (
                    <option value="">No revisions yet</option>
                  ) : (
                    archRevisions.map((r) => (
                      <option key={r.id} value={r.id}>
                        v{r.version} · {r.fileName} ({r.elementCount} el)
                      </option>
                    ))
                  )}
                </select>
              </label>
            </div>

            {state?.archSnapshot && (
              <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 font-mono tabular-nums">
                Active Combined: {state.archSnapshot.projectName} · {state.archSnapshot.fileName} · v
                {state.archSnapshot.version} · {state.archSnapshot.elementCount} elements
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-amber-700">2. Structural BIM Model Source</div>
                <div className="text-slate-500 mt-0.5">
                  Select project & revision to combine into federated scene
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenStructural}
                className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-lg whitespace-nowrap cursor-pointer"
              >
                Open Structural
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-500">Structural Project</span>
                <select
                  value={selectedStructProjectId}
                  onChange={(e) => setSelectedStructProjectId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 bg-white"
                >
                  {structProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-500">Revision</span>
                <select
                  value={selectedStructRevId}
                  onChange={(e) => setSelectedStructRevId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono text-slate-900 bg-white"
                >
                  {structRevisions.length === 0 ? (
                    <option value="">No revisions yet</option>
                  ) : (
                    structRevisions.map((r) => (
                      <option key={r.id} value={r.id}>
                        v{r.version} · {r.fileName} ({r.elementCount} el)
                      </option>
                    ))
                  )}
                </select>
              </label>
            </div>

            {state?.structSnapshot && (
              <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 font-mono tabular-nums">
                Active Combined: {state.structSnapshot.projectName} · {state.structSnapshot.fileName} · v
                {state.structSnapshot.version} · {state.structSnapshot.elementCount} elements
              </div>
            )}
          </div>
        </div>

        {/* Federated 3D Viewer + Clash List */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 h-[600px]">
            <BimViewport3D
              mode="coordination"
              elements={state?.archElements || []}
              secondaryElements={state?.structElements || []}
              clashes={clashes}
              selectedElementId={selectedElement?.id || null}
              onSelectElement={setSelectedElement}
              focusClash={focusClash}
              activeStorey={activeStorey}
              onChangeStorey={setActiveStorey}
              storeys={mergedStoreys}
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col h-[600px]">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Detected Clashes ({clashes.length})
                </h2>
                <p className="text-[11px] text-slate-500">
                  {unresolvedCount} unresolved · Click to isolate in 3D
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenStructuralClashes}
                className="text-xs font-medium text-amber-700 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span>Review in Structural</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="divide-y divide-slate-100 overflow-y-auto flex-1">
              {clashes.map((c) => {
                const isFocused = focusClash?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setFocusClash(c)}
                    className={`w-full text-left p-4 transition-colors cursor-pointer ${
                      isFocused ? 'bg-rose-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900 flex items-center gap-1.5">
                        {c.status === 'Resolved' || c.status === 'Approved Solution' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                        )}
                        {c.clashCode}
                      </span>
                      <span className="text-[11px] font-medium text-slate-600">
                        {c.severity} · {c.status}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-slate-800 mt-1">
                      {c.structElementName} <span className="text-slate-400">vs</span>{' '}
                      {c.archElementName}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                      {c.structStorey} · [{c.location.join(', ')}] m · {c.overlapVolume} m³
                    </div>
                    {c.aiRecommendation && (
                      <div className="mt-2 text-[11px] text-slate-700 bg-slate-100 rounded p-2">
                        {c.solutionSource === 'fallback' && (
                          <div className="font-medium text-amber-800 mb-1">
                            Fallback solution used
                          </div>
                        )}
                        <div className="line-clamp-2">
                          <span className="font-semibold text-amber-800">
                            {c.solutionSource === 'fallback' ? 'Guidance:' : 'AI:'}
                          </span>{' '}
                          {c.aiRecommendation}
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}

              {clashes.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-500 space-y-2">
                  <ShieldCheck className="w-7 h-7 text-emerald-600 mx-auto" />
                  <p>No geometric clashes detected between the combined models.</p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Selected Element in Federated Viewer */}
        {selectedElement && (
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
            <div>
              <span className="font-mono text-slate-500 mr-2">{selectedElement.ifcType}</span>
              <span className="font-semibold text-slate-900">{selectedElement.name}</span>
              <span className="text-slate-500 ml-2">
                ({selectedElement.tag} · {selectedElement.storey} · {selectedElement.material})
              </span>
            </div>
            <div className="font-mono tabular-nums text-slate-700">
              {selectedElement.length.toFixed(2)} × {selectedElement.width.toFixed(2)} ×{' '}
              {selectedElement.height.toFixed(2)} m · Vol {selectedElement.volume.toFixed(3)} m³
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
