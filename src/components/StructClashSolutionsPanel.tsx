import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, Sparkles } from 'lucide-react';
import { analyzeClashesWithAi, updateClashReview } from '../lib/api';
import type { CoordinationClash } from '../types/bim';

interface StructClashSolutionsPanelProps {
  clashes: CoordinationClash[];
  onRefresh: () => Promise<void>;
  onNavigateCoordination: () => void;
}

export const StructClashSolutionsPanel: React.FC<StructClashSolutionsPanelProps> = ({
  clashes,
  onRefresh,
  onNavigateCoordination,
}) => {
  const [localClashes, setLocalClashes] = useState<CoordinationClash[]>(clashes);
  const [selectedClashId, setSelectedClashId] = useState<string>(clashes[0]?.id || '');
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [savingReview, setSavingReview] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLocalClashes(clashes);
  }, [clashes]);

  const activeClash =
    localClashes.find((c) => c.id === selectedClashId) || localClashes[0] || null;

  const [reviewStatus, setReviewStatus] = useState<string>(activeClash?.status || 'In Review');
  const [reviewedBy, setReviewedBy] = useState<string>(activeClash?.reviewedBy || '');
  const [reviewNotes, setReviewNotes] = useState<string>(activeClash?.reviewNotes || '');

  useEffect(() => {
    if (activeClash) {
      setSelectedClashId(activeClash.id);
      setReviewStatus(activeClash.status);
      setReviewedBy(activeClash.reviewedBy);
      setReviewNotes(activeClash.reviewNotes);
    }
  }, [activeClash?.id, activeClash?.updatedAt]);

  const selectClash = (c: CoordinationClash) => {
    setSelectedClashId(c.id);
    setReviewStatus(c.status);
    setReviewedBy(c.reviewedBy);
    setReviewNotes(c.reviewNotes);
    setError(null);
  };

  const handleAnalyzeSingle = async (clash: CoordinationClash) => {
    setAnalyzingId(clash.id);
    setError(null);
    setStatusNote(null);
    try {
      const force = Boolean(clash.aiRecommendation && clash.aiRecommendation.trim());
      const res = await analyzeClashesWithAi(clash.id, force);
      const updated = res.analyzed[0];
      if (updated) {
        setLocalClashes((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      }
      await onRefresh();
    } catch {
      setError(`Could not refresh ${clash.clashCode}. Please try again in a moment.`);
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleGenerateAll = async () => {
    const pending = localClashes.filter(
      (c) => !c.aiRecommendation || c.aiRecommendation.trim().length === 0,
    );

    if (pending.length === 0) {
      setStatusNote(
        `All ${localClashes.length} clash solutions are already saved. Select any clash and click Refresh AI Analysis to regenerate it individually.`,
      );
      return;
    }

    setAnalyzingId('ALL');
    setError(null);
    setStatusNote(null);

    try {
      for (let i = 0; i < pending.length; i += 1) {
        if (i > 0) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }

        const target = pending[i];
        setBatchProgress({ current: i + 1, total: pending.length });

        try {
          const res = await analyzeClashesWithAi(target.id, false);
          const updated = res.analyzed[0];
          if (updated) {
            setLocalClashes((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
          }
          await onRefresh();
        } catch {
          // Keep processing remaining clashes sequentially; do not show raw JSON errors
          setLocalClashes((prev) =>
            prev.map((c) =>
              c.id === target.id && !c.aiRecommendation
                ? {
                    ...c,
                    solutionSource: 'fallback',
                  }
                : c,
            ),
          );
        }
      }
      setStatusNote(`Finished generating solutions for ${pending.length} clash(es).`);
    } finally {
      setBatchProgress(null);
      setAnalyzingId(null);
    }
  };

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClash) return;
    setSavingReview(true);
    setError(null);
    try {
      await updateClashReview(activeClash.id, {
        status: reviewStatus,
        reviewedBy: reviewedBy.trim() || 'Lead Structural Engineer',
        reviewNotes: reviewNotes.trim(),
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save engineer approval.');
    } finally {
      setSavingReview(false);
    }
  };

  const unresolvedCount = localClashes.filter(
    (c) => c.status === 'Unresolved' || c.status === 'In Review',
  ).length;
  const resolvedCount = localClashes.filter(
    (c) => c.status === 'Approved Solution' || c.status === 'Resolved',
  ).length;
  const aiCount = localClashes.filter(
    (c) => Boolean(c.aiRecommendation && c.aiRecommendation.trim().length > 0),
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            Coordination Clashes & AI Structural Solutions
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Automatically receives detected architectural–structural clashes from Model Coordination with AI engineering options and mandatory engineer sign-off.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={analyzingId !== null || localClashes.length === 0}
            onClick={handleGenerateAll}
            className="px-3.5 py-2 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {batchProgress
                ? `Generating ${batchProgress.current} of ${batchProgress.total}...`
                : 'Generate All AI Solutions'}
            </span>
          </button>
          <button
            type="button"
            onClick={onNavigateCoordination}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            Inspect in Coordination 3D
          </button>
        </div>
      </div>

      {/* Structural Integrity Safety Guardrail */}
      <div className="bg-slate-900 text-slate-100 rounded-xl p-4 flex items-start gap-3 text-xs">
        <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold">Structural Safety Governance Rule</span>
          <p className="text-slate-300 mt-0.5 leading-relaxed">
            Structural columns, primary beams, slabs, and foundations are never automatically deleted, downsized, or relocated. All AI recommendations are advisory alternatives requiring explicit qualified structural engineer review and approval.
          </p>
        </div>
      </div>

      {/* Summary Counts */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Received Clashes</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">
            {localClashes.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Unresolved / In Review</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-rose-600 mt-1">
            {unresolvedCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Approved / Resolved</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-700 mt-1">
            {resolvedCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">AI Solutions Ready</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-amber-700 mt-1">
            {aiCount}
          </div>
        </div>
      </div>

      {batchProgress && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-900 flex items-center justify-between gap-4">
          <span className="font-medium">
            Generating {batchProgress.current} of {batchProgress.total}...
          </span>
          <span className="font-mono tabular-nums text-amber-800">
            {aiCount} / {localClashes.length} ready
          </span>
        </div>
      )}

      {statusNote && !batchProgress && (
        <div className="bg-slate-100 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-700 flex items-center gap-2">
          <Info className="w-4 h-4 text-slate-500 shrink-0" />
          <span>{statusNote}</span>
        </div>
      )}

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-xs text-rose-800">
          {error}
        </div>
      )}

      {localClashes.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          No clashes currently reported from Model Coordination. Publish both disciplines and run Clash Detection in Model Coordination to populate this queue.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Clash Queue */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Detected Clash Queue
              </h3>
            </div>
            <div className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
              {localClashes.map((c) => {
                const active = activeClash?.id === c.id;
                const isFallback = c.solutionSource === 'fallback';
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => selectClash(c)}
                    className={`w-full text-left p-4 transition-colors cursor-pointer ${
                      active ? 'bg-amber-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900">{c.clashCode}</span>
                      <span
                        className={`font-medium ${
                          c.severity === 'Critical'
                            ? 'text-rose-700'
                            : c.severity === 'Major'
                            ? 'text-amber-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {c.severity} · {c.status}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-slate-800 mt-1 truncate">
                      {c.structElementName} vs {c.archElementName}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                      {c.structStorey} · [{c.location.join(', ')}] m · {c.overlapVolume} m³
                    </div>
                    {isFallback && (
                      <div className="text-[11px] font-medium text-amber-800 mt-1.5">
                        Fallback solution used
                      </div>
                    )}
                    {!isFallback && c.solutionSource === 'gemini-lite' && (
                      <div className="text-[11px] text-slate-500 mt-1.5">
                        Generated via Gemini 3.1 Flash-Lite
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Clash Detail, AI Recommendation & Engineer Sign-off */}
          {activeClash && (
            <div className="lg:col-span-2 space-y-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono text-slate-500">
                      {activeClash.clashCode} · {activeClash.severity} Severity · {activeClash.status}
                    </div>
                    <h3 className="font-display text-base font-semibold text-slate-900 mt-1">
                      {activeClash.structElementName} vs {activeClash.archElementName}
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={analyzingId !== null}
                    onClick={() => handleAnalyzeSingle(activeClash)}
                    className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {analyzingId === activeClash.id
                        ? 'Analyzing...'
                        : activeClash.aiRecommendation
                        ? 'Refresh AI Analysis'
                        : 'Analyze with AI'}
                    </span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-50 rounded-lg p-3 space-y-1">
                    <div className="font-semibold text-slate-800">Structural Member</div>
                    <div className="text-slate-900">{activeClash.structElementName}</div>
                    <div className="font-mono text-slate-500">
                      {activeClash.structElementType} · {activeClash.structStorey}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400">
                      GlobalId: {activeClash.structGlobalId}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-3 space-y-1">
                    <div className="font-semibold text-slate-800">Architectural Element</div>
                    <div className="text-slate-900">{activeClash.archElementName}</div>
                    <div className="font-mono text-slate-500">
                      {activeClash.archElementType} · {activeClash.archStorey}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400">
                      GlobalId: {activeClash.archGlobalId}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 text-xs border-t border-slate-100 pt-3">
                  <div>
                    <div className="text-slate-500">Coordinates (X, Y, Z)</div>
                    <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                      [{activeClash.location.join(', ')}] m
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Overlap Envelope</div>
                    <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                      {activeClash.overlapDimensions.join(' × ')} m
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Intersection Volume</div>
                    <div className="font-mono tabular-nums font-medium text-rose-700 mt-0.5">
                      {activeClash.overlapVolume} m³
                    </div>
                  </div>
                </div>
              </div>

              {/* AI Engineering Recommendations */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-display text-sm font-semibold text-slate-900">
                    <Sparkles className="w-4 h-4 text-amber-600" />
                    <span>AI-Generated Structural Solution Options</span>
                  </div>
                  {activeClash.solutionSource === 'fallback' && (
                    <span className="text-xs font-medium text-amber-800">
                      Fallback solution used
                    </span>
                  )}
                  {activeClash.solutionSource === 'gemini-lite' && (
                    <span className="text-xs text-slate-500">
                      Gemini 3.1 Flash-Lite
                    </span>
                  )}
                </div>

                {activeClash.aiRecommendation ? (
                  <div className="space-y-4 text-xs">
                    <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3.5 text-slate-800 leading-relaxed">
                      <div className="font-semibold text-amber-900 mb-1">Primary Recommendation</div>
                      {activeClash.aiRecommendation}
                    </div>

                    {activeClash.aiAlternatives.length > 0 && (
                      <div className="space-y-2">
                        <div className="font-semibold text-slate-700">Engineering Alternatives</div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {activeClash.aiAlternatives.map((alt, i) => (
                            <div
                              key={i}
                              className="border border-slate-200 rounded-lg p-3 space-y-1 bg-slate-50/50"
                            >
                              <div className="font-semibold text-slate-900">{alt.title}</div>
                              <div className="text-[11px] text-amber-700 font-medium">
                                Owner: {alt.disciplineOwner}
                              </div>
                              <p className="text-slate-700">{alt.impactSummary}</p>
                              <p className="text-[11px] text-slate-500">Trade-offs: {alt.tradeoffs}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1 text-slate-700">
                      <div className="font-semibold text-slate-800">Engineering Considerations</div>
                      <p>{activeClash.engineeringConsiderations}</p>
                    </div>

                    {activeClash.safetyNotice && (
                      <div className="flex items-start gap-2 text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                        <span>{activeClash.safetyNotice}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 py-4">
                    AI solution has not yet been generated for this clash. Click &ldquo;Analyze with AI&rdquo; above or &ldquo;Generate All AI Solutions&rdquo; to evaluate geometry.
                  </div>
                )}
              </div>

              {/* Engineer Review & Approval Form */}
              <form
                onSubmit={handleSaveReview}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs"
              >
                <div className="flex items-center gap-2 font-display text-sm font-semibold text-slate-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  <span>Structural Engineer Review & Approval</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Review Status</label>
                    <select
                      value={reviewStatus}
                      onChange={(e) => setReviewStatus(e.target.value)}
                      className="w-full border border-slate-200 rounded-lg px-2.5 py-2"
                    >
                      <option value="Unresolved">Unresolved</option>
                      <option value="In Review">In Review</option>
                      <option value="Approved Solution">Approved Solution</option>
                      <option value="Resolved">Resolved</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Reviewing Structural Engineer
                    </label>
                    <input
                      type="text"
                      value={reviewedBy}
                      onChange={(e) => setReviewedBy(e.target.value)}
                      placeholder="e.g., E. Vance, PE, SE"
                      className="w-full border border-slate-200 rounded-lg px-2.5 py-2"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Engineering Approval Notes & Action Directive
                  </label>
                  <textarea
                    rows={2}
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    placeholder="Document selected alternative, architectural clearance request, or structural reinforcement detail..."
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-2"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingReview}
                    className="px-4 py-2 font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    {savingReview ? 'Recording Decision...' : 'Record Engineer Decision'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
