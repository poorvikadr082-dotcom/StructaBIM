import React, { useMemo, useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import type { BimElement, ModelRevision } from '../types/bim';

interface StructEngineeringPanelProps {
  revision: ModelRevision | null;
  elements: BimElement[];
  selectedElementId: string | null;
  onSelectElement: (el: BimElement) => void;
}

export const StructEngineeringPanel: React.FC<StructEngineeringPanelProps> = ({
  revision,
  elements,
  selectedElementId,
  onSelectElement,
}) => {
  const [selectedStorey, setSelectedStorey] = useState<string>('ALL');
  const [scheduleTab, setScheduleTab] = useState<
    'beams' | 'columns' | 'slabs' | 'foundations' | 'materials' | 'all'
  >('beams');
  const [searchQuery, setSearchQuery] = useState('');

  const storeys = revision?.storeys || [];

  const filteredByStorey = useMemo(() => {
    if (selectedStorey === 'ALL') return elements;
    return elements.filter((e) => e.storey === selectedStorey);
  }, [elements, selectedStorey]);

  const floorSummaries = useMemo(() => {
    return storeys.map((st) => {
      const fl = elements.filter((e) => e.storey === st.name);
      const beams = fl.filter((e) => e.ifcType === 'IFCBEAM');
      const cols = fl.filter((e) => e.ifcType === 'IFCCOLUMN');
      const slabs = fl.filter((e) => e.ifcType === 'IFCSLAB');
      const footings = fl.filter((e) => e.ifcType === 'IFCFOOTING' || e.ifcType === 'IFCPILE');
      const concreteVol = fl
        .filter((e) => /concrete/i.test(e.material))
        .reduce((a, b) => a + b.volume, 0);
      return {
        name: st.name,
        elevation: st.elevation,
        beams: beams.length,
        columns: cols.length,
        slabs: slabs.length,
        foundations: footings.length,
        totalVolume: fl.reduce((a, b) => a + b.volume, 0),
        concreteVolume: concreteVol,
      };
    });
  }, [elements, storeys]);

  const memberCounts = useMemo(() => {
    return {
      beams: elements.filter((e) => e.ifcType === 'IFCBEAM').length,
      columns: elements.filter((e) => e.ifcType === 'IFCCOLUMN').length,
      slabs: elements.filter((e) => e.ifcType === 'IFCSLAB').length,
      foundations: elements.filter((e) => e.ifcType === 'IFCFOOTING' || e.ifcType === 'IFCPILE').length,
      totalConcreteVol: elements
        .filter((e) => /concrete/i.test(e.material))
        .reduce((a, b) => a + b.volume, 0),
    };
  }, [elements]);

  const materialBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { material: string; count: number; totalVolume: number; totalArea: number; types: Set<string> }
    >();
    filteredByStorey.forEach((e) => {
      const key = e.material || 'Unspecified';
      const cur = map.get(key) || {
        material: key,
        count: 0,
        totalVolume: 0,
        totalArea: 0,
        types: new Set<string>(),
      };
      cur.count += 1;
      cur.totalVolume += e.volume;
      cur.totalArea += e.area;
      cur.types.add(e.category);
      map.set(key, cur);
    });
    return Array.from(map.values()).sort((a, b) => b.totalVolume - a.totalVolume);
  }, [filteredByStorey]);

  const missingPropElements = useMemo(() => {
    return elements.filter(
      (e) =>
        !e.material ||
        e.material === 'Unspecified' ||
        e.volume <= 0 ||
        Object.keys(e.properties).length === 0,
    );
  }, [elements]);

  // Structural Framing Plan SVG generated from actual parsed IFC bounding boxes
  const planStorey = selectedStorey !== 'ALL' ? selectedStorey : storeys[0]?.name || '';
  const planElements = useMemo(
    () => elements.filter((e) => e.storey === planStorey),
    [elements, planStorey],
  );

  const planBounds = useMemo(() => {
    let minX = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxZ = -Infinity;
    planElements.forEach((e) => {
      if (e.bbox.min[0] < minX) minX = e.bbox.min[0];
      if (e.bbox.min[2] < minZ) minZ = e.bbox.min[2];
      if (e.bbox.max[0] > maxX) maxX = e.bbox.max[0];
      if (e.bbox.max[2] > maxZ) maxZ = e.bbox.max[2];
    });
    if (!Number.isFinite(minX)) return { minX: -1, minZ: -17, width: 26, height: 18 };
    const pad = 1.5;
    return {
      minX: minX - pad,
      minZ: minZ - pad,
      width: Math.max(4, maxX - minX + pad * 2),
      height: Math.max(4, maxZ - minZ + pad * 2),
    };
  }, [planElements]);

  const scheduleRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filteredByStorey.filter((e) => {
      if (scheduleTab === 'beams' && e.ifcType !== 'IFCBEAM') return false;
      if (scheduleTab === 'columns' && e.ifcType !== 'IFCCOLUMN') return false;
      if (scheduleTab === 'slabs' && e.ifcType !== 'IFCSLAB') return false;
      if (scheduleTab === 'foundations' && e.ifcType !== 'IFCFOOTING' && e.ifcType !== 'IFCPILE') {
        return false;
      }
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.tag.toLowerCase().includes(q) ||
        e.ifcType.toLowerCase().includes(q) ||
        e.material.toLowerCase().includes(q) ||
        e.storey.toLowerCase().includes(q)
      );
    });
  }, [filteredByStorey, scheduleTab, searchQuery]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            Structural Engineering Workspace
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Member schedules, structural framing plans, concrete & steel material breakdowns, and property audits from the preserved IFC model.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-slate-600">Floor Level</label>
          <select
            value={selectedStorey}
            onChange={(e) => setSelectedStorey(e.target.value)}
            className="text-xs border border-slate-200 bg-white rounded-lg px-3 py-2 focus:outline-none focus:border-amber-600"
          >
            <option value="ALL">All Floors ({elements.length} members)</option>
            {storeys.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name} ({s.elevation.toFixed(2)}m)
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Structural Member Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Structural Beams</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
            {memberCounts.beams}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">IfcBeam</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Structural Columns</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
            {memberCounts.columns}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">IfcColumn</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Structural Slabs</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
            {memberCounts.slabs}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">IfcSlab</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Foundations</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
            {memberCounts.foundations}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">IfcFooting / Pile</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Concrete Vol.</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-amber-700 mt-1">
            {memberCounts.totalConcreteVol.toFixed(2)} m³
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Extracted from IFC</div>
        </div>
      </div>

      {/* Missing Property Audit Banner (never silently invents missing data) */}
      {missingPropElements.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-900">
            <span className="font-semibold">
              Property Audit: {missingPropElements.length} structural member(s) have incomplete IFC attributes
            </span>
            <p className="text-amber-800 mt-0.5">
              Elements flagged:{' '}
              {missingPropElements
                .slice(0, 6)
                .map((e) => e.tag || e.name)
                .join(', ')}
              {missingPropElements.length > 6 ? ` (+${missingPropElements.length - 6} more)` : ''}.
              Missing values remain marked as Unspecified until updated in the authoritative IFC model.
            </p>
          </div>
        </div>
      )}

      {/* Structural Framing Plan SVG + Floor-Wise Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Structural Framing Plan — {planStorey || 'No Storey'}
              </h3>
              <p className="text-xs text-slate-500">
                Click any beam, column, slab, or footing in plan to inspect its cross-section and IFC properties.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500">{planElements.length} members</span>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg overflow-hidden">
            <svg
              viewBox={`${planBounds.minX} ${planBounds.minZ} ${planBounds.width} ${planBounds.height}`}
              className="w-full h-64"
            >
              {planElements
                .filter((e) => e.ifcType === 'IFCSLAB' || e.ifcType === 'IFCFOOTING')
                .map((e) => {
                  const w = Math.max(0.15, e.bbox.max[0] - e.bbox.min[0]);
                  const h = Math.max(0.15, e.bbox.max[2] - e.bbox.min[2]);
                  const isSel = e.id === selectedElementId;
                  return (
                    <rect
                      key={e.id}
                      x={e.bbox.min[0]}
                      y={e.bbox.min[2]}
                      width={w}
                      height={h}
                      fill={
                        isSel
                          ? 'rgba(217,119,6,0.28)'
                          : e.ifcType === 'IFCFOOTING'
                          ? '#cbd5e1'
                          : '#e2e8f0'
                      }
                      fillOpacity={0.55}
                      stroke={isSel ? '#b45309' : '#94a3b8'}
                      strokeWidth={0.07}
                      className="cursor-pointer"
                      onClick={() => onSelectElement(e)}
                    >
                      <title>{`${e.name} (${e.tag})`}</title>
                    </rect>
                  );
                })}

              {planElements
                .filter((e) => e.ifcType === 'IFCBEAM' || e.ifcType === 'IFCMEMBER')
                .map((e) => {
                  const w = Math.max(0.12, e.bbox.max[0] - e.bbox.min[0]);
                  const h = Math.max(0.12, e.bbox.max[2] - e.bbox.min[2]);
                  const isSel = e.id === selectedElementId;
                  return (
                    <rect
                      key={e.id}
                      x={e.bbox.min[0]}
                      y={e.bbox.min[2]}
                      width={w}
                      height={h}
                      fill={isSel ? '#d97706' : '#0284c7'}
                      fillOpacity={isSel ? 0.9 : 0.72}
                      stroke={isSel ? '#78350f' : '#0369a1'}
                      strokeWidth={0.06}
                      className="cursor-pointer"
                      onClick={() => onSelectElement(e)}
                    >
                      <title>{`${e.name} (${e.tag})`}</title>
                    </rect>
                  );
                })}

              {planElements
                .filter((e) => e.ifcType === 'IFCCOLUMN')
                .map((e) => {
                  const w = Math.max(0.25, e.bbox.max[0] - e.bbox.min[0]);
                  const h = Math.max(0.25, e.bbox.max[2] - e.bbox.min[2]);
                  const isSel = e.id === selectedElementId;
                  return (
                    <rect
                      key={e.id}
                      x={e.bbox.min[0]}
                      y={e.bbox.min[2]}
                      width={w}
                      height={h}
                      fill={isSel ? '#b45309' : '#0f172a'}
                      stroke={isSel ? '#f59e0b' : '#334155'}
                      strokeWidth={0.08}
                      className="cursor-pointer"
                      onClick={() => onSelectElement(e)}
                    >
                      <title>{`${e.name} (${e.tag})`}</title>
                    </rect>
                  );
                })}
            </svg>
          </div>
          <div className="flex flex-wrap gap-4 text-[11px] text-slate-600 mt-2.5">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 bg-slate-900 inline-block rounded-xs" /> Columns
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 bg-sky-600 inline-block rounded-xs" /> Beams
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 bg-slate-300 inline-block rounded-xs" /> Slabs & Footings
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Floor-Wise Structural Breakdown
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Level</th>
                  <th className="py-2.5 px-3 font-medium text-right">Elev. (m)</th>
                  <th className="py-2.5 px-3 font-medium text-right">Beams</th>
                  <th className="py-2.5 px-3 font-medium text-right">Cols</th>
                  <th className="py-2.5 px-3 font-medium text-right">Slabs</th>
                  <th className="py-2.5 px-3 font-medium text-right">Footings</th>
                  <th className="py-2.5 px-3 font-medium text-right">Vol (m³)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {floorSummaries.map((fl) => (
                  <tr
                    key={fl.name}
                    onClick={() => setSelectedStorey(fl.name)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-2.5 px-3 font-medium text-slate-900">{fl.name}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {fl.elevation.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{fl.beams}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{fl.columns}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{fl.slabs}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{fl.foundations}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {fl.totalVolume.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Member Schedules & Material Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['beams', 'Beam Schedule'],
                ['columns', 'Column Schedule'],
                ['slabs', 'Slab Schedule'],
                ['foundations', 'Foundation Schedule'],
                ['materials', 'Material Table'],
                ['all', 'All Structural Members'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setScheduleTab(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors ${
                  scheduleTab === key
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter tag, grade, storey..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-amber-600"
            />
          </div>
        </div>

        {scheduleTab === 'materials' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Structural Material</th>
                  <th className="py-2.5 px-3 font-medium">Categories</th>
                  <th className="py-2.5 px-3 font-medium text-right">Member Count</th>
                  <th className="py-2.5 px-3 font-medium text-right">Total Area (m²)</th>
                  <th className="py-2.5 px-4 font-medium text-right">Total Volume (m³)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {materialBreakdown.map((m) => (
                  <tr key={m.material} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{m.material}</td>
                    <td className="py-2.5 px-3 text-slate-600">{Array.from(m.types).join(', ')}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.count}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {m.totalArea.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {m.totalVolume.toFixed(3)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Tag</th>
                  <th className="py-2.5 px-3 font-medium">Member Name</th>
                  <th className="py-2.5 px-3 font-medium">IFC Type</th>
                  <th className="py-2.5 px-3 font-medium">Floor Level</th>
                  <th className="py-2.5 px-3 font-medium text-right">L × W × H (m)</th>
                  <th className="py-2.5 px-3 font-medium text-right">Volume (m³)</th>
                  <th className="py-2.5 px-4 font-medium">Material</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {scheduleRows.map((el) => {
                  const selected = el.id === selectedElementId;
                  return (
                    <tr
                      key={el.id}
                      onClick={() => onSelectElement(el)}
                      className={`cursor-pointer ${selected ? 'bg-amber-50' : 'hover:bg-slate-50'}`}
                    >
                      <td className="py-2 px-4 font-mono text-slate-700">{el.tag}</td>
                      <td className="py-2 px-3 font-medium text-slate-900">{el.name}</td>
                      <td className="py-2 px-3 font-mono text-slate-500">{el.ifcType}</td>
                      <td className="py-2 px-3 text-slate-600">{el.storey}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {el.length.toFixed(2)} × {el.width.toFixed(2)} × {el.height.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-medium">
                        {el.volume.toFixed(3)}
                      </td>
                      <td className="py-2 px-4 text-slate-600">{el.material}</td>
                    </tr>
                  );
                })}
                {scheduleRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No structural members match the selected filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
