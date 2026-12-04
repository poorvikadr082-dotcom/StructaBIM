import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Download,
  FileCode2,
  GitCompare,
  Layers,
  Sliders,
  UploadCloud,
} from 'lucide-react';
import {
  generateParametricModel,
  importSampleRevision,
  publishToCoordination,
  uploadIfcFileWithProgress,
} from '../lib/api';
import type { BimProject, Discipline, ModelRevision } from '../types/bim';

interface IfcUploadPanelProps {
  discipline: Discipline;
  project: BimProject | null;
  revisions: ModelRevision[];
  activeRevisionId: string | null;
  onSelectRevision: (revId: string) => void;
  onUploaded: (rev: ModelRevision) => Promise<void>;
  onOpenViewer?: () => void;
  onOpenCoordination?: () => void;
}

export const IfcUploadPanel: React.FC<IfcUploadPanelProps> = ({
  discipline,
  project,
  revisions,
  activeRevisionId,
  onSelectRevision,
  onUploaded,
  onOpenViewer,
  onOpenCoordination,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploadedBy, setUploadedBy] = useState(
    discipline === 'architectural' ? 'Elena Vance, AIA' : 'Marcus Chen, PE',
  );
  const [notes, setNotes] = useState('');
  const [progress, setProgress] = useState<number>(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [compareRevId, setCompareRevId] = useState<string | null>(
    revisions[0]?.id || null,
  );

  // Shared dimensional defaults synced with active project
  const [genWidth, setGenWidth] = useState<number>(project?.width || 24);
  const [genLength, setGenLength] = useState<number>(project?.length || 16);
  const [genFloors, setGenFloors] = useState<number>(project?.floors || 3);
  const [genFloorHeight, setGenFloorHeight] = useState<number>(3.6);
  const [autoPublishCoord, setAutoPublishCoord] = useState<boolean>(true);

  // Architectural-only parametric fields
  const [partitionLayout, setPartitionLayout] = useState<
    'central_spine' | 'multi_zone' | 'open_plan'
  >('central_spine');
  const [doorHeight, setDoorHeight] = useState<number>(2.97);
  const [facadeStyle, setFacadeStyle] = useState<
    'mixed_curtain_wall' | 'all_curtain_wall' | 'punched_precast'
  >('mixed_curtain_wall');
  const [includeStaircase, setIncludeStaircase] = useState<boolean>(true);

  // Structural-only parametric fields
  const [baysX, setBaysX] = useState<number>(4);
  const [baysY, setBaysY] = useState<number>(2);
  const [columnSizeMm, setColumnSizeMm] = useState<number>(450);
  const [beamDepthMm, setBeamDepthMm] = useState<number>(650);
  const [includeLateralBracing, setIncludeLateralBracing] = useState<boolean>(true);
  const [includeFootings, setIncludeFootings] = useState<boolean>(true);

  useEffect(() => {
    if (!project) return;
    if (project.width > 0) setGenWidth(project.width);
    if (project.length > 0) setGenLength(project.length);
    if (project.floors > 0) setGenFloors(project.floors);
    if (project.height > 0 && project.floors > 0) {
      const avg = Number((project.height / project.floors).toFixed(2));
      if (avg >= 2.8 && avg <= 6.0) setGenFloorHeight(avg);
    }
  }, [project?.id, project?.width, project?.length, project?.floors, project?.height]);

  const handleGenerateParametric = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) {
      setError('Create or select a project first.');
      return;
    }

    setBusy(true);
    setError(null);
    setProgress(35);
    setStatusMsg(
      discipline === 'architectural'
        ? 'Generating parametric Architectural IFC4 model & extracting 3D geometry...'
        : 'Generating parametric Structural IFC4 frame & extracting 3D geometry...',
    );

    try {
      const rev =
        discipline === 'architectural'
          ? await generateParametricModel({
              discipline: 'architectural',
              projectId: project.id,
              modelName: project.name,
              width: genWidth,
              length: genLength,
              floors: genFloors,
              floorHeight: genFloorHeight,
              partitionLayout,
              doorHeight,
              facadeStyle,
              includeStaircase,
              uploadedBy,
              notes: notes.trim() || undefined,
              publishToCoordination: autoPublishCoord,
            })
          : await generateParametricModel({
              discipline: 'structural',
              projectId: project.id,
              modelName: project.name,
              width: genWidth,
              length: genLength,
              floors: genFloors,
              floorHeight: genFloorHeight,
              baysX,
              baysY,
              columnSizeMm,
              beamDepthMm,
              includeLateralBracing,
              includeFootings,
              uploadedBy,
              notes: notes.trim() || undefined,
              publishToCoordination: autoPublishCoord,
            });

      setProgress(100);
      setStatusMsg(
        `Generated ${rev.fileName} (v${rev.version} · ${rev.elementCount} elements across ${rev.storeyCount} storeys)${
          autoPublishCoord ? ' and synced to Model Coordination.' : '.'
        }`,
      );
      setNotes('');
      setCompareRevId(rev.id);
      await onUploaded(rev);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate parametric model.');
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  };

  const processFile = async (file: File) => {
    if (!project) {
      setError('Create or select a project first.');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.ifc')) {
      setError('Invalid file format. Only IFC2x3 and IFC4 (.ifc) STEP files are supported.');
      return;
    }
    if (file.size === 0 || file.size > 50 * 1024 * 1024) {
      setError('File size must be between 1 byte and 50 MB.');
      return;
    }

    setBusy(true);
    setError(null);
    setProgress(5);
    setStatusMsg(`Uploading ${file.name}...`);

    try {
      const rev = await uploadIfcFileWithProgress({
        projectId: project.id,
        discipline,
        file,
        uploadedBy,
        notes,
        onProgress: (pct) => {
          setProgress(pct);
          if (pct >= 100) {
            setStatusMsg('Extracting IFC geometry, storeys, materials & properties via web-ifc...');
          }
        },
      });
      setStatusMsg(
        `Processed Revision v${rev.version} (${rev.schemaVersion}, ${rev.elementCount} elements across ${rev.storeyCount} storeys).`,
      );
      setNotes('');
      setCompareRevId(rev.id);
      await onUploaded(rev);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse IFC file.');
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  };

  const handleSampleRevision = async () => {
    if (!project) return;
    setBusy(true);
    setError(null);
    setProgress(40);
    setStatusMsg('Generating & parsing IFC4 Revision v2 via web-ifc...');
    try {
      const rev = await importSampleRevision({
        projectId: project.id,
        discipline,
        variant: 'v2',
        uploadedBy,
        notes: notes || 'Revision v2 update with modified & added BIM components for diff review.',
      });
      setProgress(100);
      setStatusMsg(`Imported Revision v${rev.version} (${rev.elementCount} elements).`);
      setCompareRevId(rev.id);
      await onUploaded(rev);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sample import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendRevisionToCoordination = async (revId: string) => {
    setBusy(true);
    setError(null);
    try {
      await publishToCoordination(revId);
      setStatusMsg('Published selected revision snapshot to Model Coordination.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish to Coordination.');
    } finally {
      setBusy(false);
    }
  };

  const selectedCompare =
    revisions.find((r) => r.id === compareRevId) ||
    revisions.find((r) => r.id === activeRevisionId) ||
    revisions[0] ||
    null;

  const isArch = discipline === 'architectural';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            {isArch
              ? 'Architectural BIM Generator, Upload & Revisions'
              : 'Structural BIM Generator, Upload & Revisions'}
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {isArch
              ? 'Generate a parametric Architectural IFC4 model independently or upload external IFC2x3/IFC4 files.'
              : 'Generate a parametric Structural IFC4 frame independently or upload external IFC2x3/IFC4 files.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={`/api/samples/${discipline}/v1`}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Sample IFC</span>
          </a>
          <button
            type="button"
            disabled={busy || !project}
            onClick={handleSampleRevision}
            className="px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            Load Sample Rev v2
          </button>
        </div>
      </div>

      {/* Parametric IFC4 Model Generator */}
      <form
        onSubmit={handleGenerateParametric}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Sliders className={`w-4 h-4 ${isArch ? 'text-blue-600' : 'text-amber-600'}`} />
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                {isArch
                  ? 'Generate Parametric Architectural Model (IFC4)'
                  : 'Generate Parametric Structural Model (IFC4)'}
              </h3>
              <p className="text-xs text-slate-500">
                {isArch
                  ? 'Builds floor finishes, ceilings, exterior facades, windows, partitions, doors, rooms, and staircases.'
                  : 'Builds concrete pad footings, grid columns, structural RC floor slabs, primary/transfer girders, and bracing.'}
              </p>
            </div>
          </div>
          {project && (
            <span className="text-xs font-mono text-slate-500">
              Target Project: {project.name}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <label className="block space-y-1">
            <span className="font-medium text-slate-700">Building Width (m)</span>
            <input
              type="number"
              min={8}
              max={80}
              step={0.5}
              value={genWidth}
              onChange={(e) => setGenWidth(Number(e.target.value))}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-900"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700">Building Length (m)</span>
            <input
              type="number"
              min={8}
              max={60}
              step={0.5}
              value={genLength}
              onChange={(e) => setGenLength(Number(e.target.value))}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-900"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700">Floors / Levels</span>
            <input
              type="number"
              min={1}
              max={12}
              step={1}
              value={genFloors}
              onChange={(e) => setGenFloors(Number(e.target.value))}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-900"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700">Floor-to-Floor (m)</span>
            <input
              type="number"
              min={2.8}
              max={6.0}
              step={0.1}
              value={genFloorHeight}
              onChange={(e) => setGenFloorHeight(Number(e.target.value))}
              className="w-full border border-slate-300 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-900"
            />
          </label>

          {isArch ? (
            <>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Interior Partition Layout</span>
                <select
                  value={partitionLayout}
                  onChange={(e) =>
                    setPartitionLayout(
                      e.target.value as 'central_spine' | 'multi_zone' | 'open_plan',
                    )
                  }
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-slate-900 bg-white"
                >
                  <option value="central_spine">Central Spine Corridor</option>
                  <option value="multi_zone">Multi-Zone Partitions</option>
                  <option value="open_plan">Open Plan (No Partitions)</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Portal Door Height (m)</span>
                <select
                  value={doorHeight}
                  onChange={(e) => setDoorHeight(Number(e.target.value))}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-2 font-mono text-slate-900 bg-white"
                >
                  <option value={2.4}>2.40 m Standard</option>
                  <option value={2.7}>2.70 m High</option>
                  <option value={2.97}>2.97 m Full-Height Portal</option>
                </select>
              </label>
              <label className="block space-y-1 sm:col-span-2">
                <span className="font-medium text-slate-700">Exterior Facade System</span>
                <select
                  value={facadeStyle}
                  onChange={(e) =>
                    setFacadeStyle(
                      e.target.value as
                        | 'mixed_curtain_wall'
                        | 'all_curtain_wall'
                        | 'punched_precast',
                    )
                  }
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-slate-900 bg-white"
                >
                  <option value="mixed_curtain_wall">Mixed Limestone & East Curtain Wall</option>
                  <option value="all_curtain_wall">Full Perimeter Curtain Wall</option>
                  <option value="punched_precast">Punched Precast Concrete Envelope</option>
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Grid Bays (X-Axis)</span>
                <input
                  type="number"
                  min={2}
                  max={8}
                  step={1}
                  value={baysX}
                  onChange={(e) => setBaysX(Number(e.target.value))}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-900"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Grid Bays (Y-Axis)</span>
                <input
                  type="number"
                  min={1}
                  max={5}
                  step={1}
                  value={baysY}
                  onChange={(e) => setBaysY(Number(e.target.value))}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-900"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">RC Column Section</span>
                <select
                  value={columnSizeMm}
                  onChange={(e) => setColumnSizeMm(Number(e.target.value))}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-2 font-mono text-slate-900 bg-white"
                >
                  <option value={350}>350 × 350 mm</option>
                  <option value={450}>450 × 450 mm</option>
                  <option value={600}>600 × 600 mm</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Transfer Girder Depth</span>
                <select
                  value={beamDepthMm}
                  onChange={(e) => setBeamDepthMm(Number(e.target.value))}
                  className="w-full border border-slate-300 rounded-lg px-2.5 py-2 font-mono text-slate-900 bg-white"
                >
                  <option value={450}>450 mm Standard</option>
                  <option value={650}>650 mm Deep Transfer</option>
                  <option value={800}>800 mm Heavy Girder</option>
                </select>
              </label>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700">
            {isArch ? (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeStaircase}
                  onChange={(e) => setIncludeStaircase(e.target.checked)}
                />
                <span>Include Atrium Staircases</span>
              </label>
            ) : (
              <>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeLateralBracing}
                    onChange={(e) => setIncludeLateralBracing(e.target.checked)}
                  />
                  <span>Include South Lateral Bracing</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeFootings}
                    onChange={(e) => setIncludeFootings(e.target.checked)}
                  />
                  <span>Include Spread Footings</span>
                </label>
              </>
            )}

            <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-800">
              <input
                type="checkbox"
                checked={autoPublishCoord}
                onChange={(e) => setAutoPublishCoord(e.target.checked)}
              />
              <span>Auto-send to Model Coordination</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenViewer && revisions.length > 0 && (
              <button
                type="button"
                onClick={onOpenViewer}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Box className="w-3.5 h-3.5" />
                <span>Open 3D Viewer</span>
              </button>
            )}
            {onOpenCoordination && (
              <button
                type="button"
                onClick={onOpenCoordination}
                className="px-3 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Open Model Coordination</span>
              </button>
            )}
            <button
              type="submit"
              disabled={busy || !project}
              className={`px-4 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap ${
                isArch
                  ? 'bg-blue-600 hover:bg-blue-700'
                  : 'bg-amber-600 hover:bg-amber-700'
              }`}
            >
              {busy
                ? 'Generating IFC4 Model...'
                : isArch
                ? 'Generate Architectural Model'
                : 'Generate Structural Model'}
            </button>
          </div>
        </div>
      </form>

      {/* Upload Box */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <label className="block space-y-1">
            <span className="font-medium text-slate-700">Uploaded / Generated By</span>
            <input
              type="text"
              value={uploadedBy}
              onChange={(e) => setUploadedBy(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700">Revision Notes</span>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Summary of architectural or structural changes in this version"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
            />
          </label>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) processFile(file);
          }}
          className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
            dragOver
              ? 'border-blue-500 bg-blue-50/50'
              : 'border-slate-300 bg-slate-50/50 hover:border-slate-400'
          }`}
        >
          <UploadCloud className="w-9 h-9 text-slate-400 mx-auto mb-2" />
          <p className="font-display text-sm font-semibold text-slate-900">
            Or drag and drop an external IFC2x3 or IFC4 (.ifc) file here
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Extracts real 3D meshes, spatial levels, materials, and IFC property sets (up to 50 MB)
          </p>
          <input
            ref={inputRef}
            type="file"
            accept=".ifc"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) processFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="mt-4 px-4 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-lg cursor-pointer"
          >
            Browse .IFC File
          </button>
        </div>

        {(busy || statusMsg) && (
          <div className="space-y-2">
            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  isArch ? 'bg-blue-600' : 'bg-amber-600'
                }`}
                style={{ width: `${progress}%` }}
              />
            </div>
            {statusMsg && (
              <p className="text-xs text-slate-700 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>{statusMsg}</span>
              </p>
            )}
          </div>
        )}

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-xs text-red-800">
            {error}
          </div>
        )}
      </div>

      {/* Revisions Table & Revision Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Upload History & Preserved Versions ({revisions.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {revisions.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center">
                No model revisions created yet for this project. Generate one above or upload an IFC file.
              </div>
            ) : (
              revisions.map((rev) => {
                const isActive = rev.id === activeRevisionId;
                return (
                  <div
                    key={rev.id}
                    className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isActive ? 'bg-slate-50' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <FileCode2 className="w-4 h-4 text-slate-400 shrink-0" />
                        <span className="truncate">{rev.fileName}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-1">
                        <span className="font-mono font-medium text-slate-700">v{rev.version}</span>
                        <span aria-hidden="true">·</span>
                        <span>{rev.schemaVersion}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{rev.elementCount} elements</span>
                        <span aria-hidden="true">·</span>
                        <span>{rev.uploadedBy}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(rev.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      {rev.notes && <p className="text-xs text-slate-600 mt-1">{rev.notes}</p>}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSendRevisionToCoordination(rev.id)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                        title="Send this revision snapshot to Model Coordination"
                      >
                        Sync Coord
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectRevision(rev.id);
                          setCompareRevId(rev.id);
                        }}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap ${
                          isActive
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {isActive ? 'Loaded' : 'Load Version'}
                      </button>
                      <a
                        href={`/api/revisions/${rev.id}/download`}
                        className="p-1.5 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-md"
                        title="Download original IFC file"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Revision Diff Panel */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-slate-500" />
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Revision Comparison
              </h3>
            </div>
            {selectedCompare && (
              <span className="text-xs font-mono text-slate-500">v{selectedCompare.version}</span>
            )}
          </div>
          <div className="p-4 text-xs space-y-4 overflow-y-auto max-h-[420px]">
            {!selectedCompare || !selectedCompare.diff ? (
              <p className="text-slate-500">
                {selectedCompare?.version === 1
                  ? 'Revision v1 is the baseline model. Generate or upload another revision to compare added, deleted, modified, and unchanged elements.'
                  : 'Select a revision above to inspect element-level changes.'}
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <div className="text-slate-500">Added Elements</div>
                    <div className="font-mono tabular-nums text-lg font-semibold text-emerald-700">
                      +{selectedCompare.diff.added.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Deleted Elements</div>
                    <div className="font-mono tabular-nums text-lg font-semibold text-red-700">
                      -{selectedCompare.diff.deleted.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Modified Elements</div>
                    <div className="font-mono tabular-nums text-lg font-semibold text-amber-700">
                      {selectedCompare.diff.modified.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Unchanged Elements</div>
                    <div className="font-mono tabular-nums text-lg font-semibold text-slate-700">
                      {selectedCompare.diff.unchangedCount}
                    </div>
                  </div>
                </div>

                {selectedCompare.diff.added.length > 0 && (
                  <div>
                    <h4 className="font-semibold text-emerald-800 mb-1">Added</h4>
                    <ul className="space-y-1">
                      {selectedCompare.diff.added.map((a) => (
                        <li key={a.globalId} className="text-slate-700">
                          {a.name} <span className="text-slate-400">({a.storey})</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {selectedCompare.diff.modified.length > 0 && (
                  <div>
                    <h4 className="font-semibold text-amber-800 mb-1">Modified</h4>
                    <ul className="space-y-1.5">
                      {selectedCompare.diff.modified.map((m) => (
                        <li key={m.globalId} className="text-slate-700">
                          <div className="font-medium">{m.name}</div>
                          <div className="text-[11px] text-slate-500">{m.changes.join(' · ')}</div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {selectedCompare.diff.deleted.length > 0 && (
                  <div>
                    <h4 className="font-semibold text-red-800 mb-1">Deleted</h4>
                    <ul className="space-y-1">
                      {selectedCompare.diff.deleted.map((d) => (
                        <li key={d.globalId} className="text-slate-700">
                          {d.name} <span className="text-slate-400">({d.storey})</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
