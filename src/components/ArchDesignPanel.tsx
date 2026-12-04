import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { BimElement, ModelRevision } from '../types/bim';

interface ArchDesignPanelProps {
  revision: ModelRevision | null;
  elements: BimElement[];
  selectedElementId: string | null;
  onSelectElement: (el: BimElement) => void;
}

export const ArchDesignPanel: React.FC<ArchDesignPanelProps> = ({
  revision,
  elements,
  selectedElementId,
  onSelectElement,
}) => {
  const [selectedStorey, setSelectedStorey] = useState<string>('ALL');
  const [scheduleTab, setScheduleTab] = useState<'rooms' | 'doors' | 'windows' | 'walls' | 'all'>('rooms');
  const [searchQuery, setSearchQuery] = useState('');

  const storeys = revision?.storeys || [];

  const filteredByStorey = useMemo(() => {
    if (selectedStorey === 'ALL') return elements;
    return elements.filter((e) => e.storey === selectedStorey);
  }, [elements, selectedStorey]);

  const floorSummaries = useMemo(() => {
    return storeys.map((st) => {
      const fl = elements.filter((e) => e.storey === st.name);
      const rooms = fl.filter((e) => e.ifcType === 'IFCSPACE');
      const slabs = fl.filter((e) => e.ifcType === 'IFCSLAB');
      const roomArea = rooms.reduce((a, b) => a + b.area, 0);
      const grossSlabArea = slabs.reduce((a, b) => a + b.area, 0);
      return {
        name: st.name,
        elevation: st.elevation,
        rooms: rooms.length,
        netRoomArea: roomArea,
        grossArea: grossSlabArea,
        walls: fl.filter((e) => e.ifcType.includes('WALL')).length,
        doors: fl.filter((e) => e.ifcType === 'IFCDOOR').length,
        windows: fl.filter((e) => e.ifcType === 'IFCWINDOW').length,
      };
    });
  }, [elements, storeys]);

  const totalBuildingNetArea = useMemo(
    () => floorSummaries.reduce((acc, f) => acc + f.netRoomArea, 0),
    [floorSummaries],
  );
  const totalBuildingGrossArea = useMemo(
    () => floorSummaries.reduce((acc, f) => acc + f.grossArea, 0),
    [floorSummaries],
  );

  // Interactive SVG 2D Floor Plan extracted directly from actual IFC element bounding boxes!
  const planStorey = selectedStorey !== 'ALL' ? selectedStorey : storeys[0]?.name || '';
  const planElements = useMemo(
    () => elements.filter((e) => e.storey === planStorey && e.ifcType !== 'IFCCOVERING'),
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
      if (scheduleTab === 'rooms' && e.ifcType !== 'IFCSPACE') return false;
      if (scheduleTab === 'doors' && e.ifcType !== 'IFCDOOR') return false;
      if (scheduleTab === 'windows' && e.ifcType !== 'IFCWINDOW') return false;
      if (scheduleTab === 'walls' && !e.ifcType.includes('WALL')) return false;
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
            Architectural Design Workspace
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Floor-wise building plans, room/door/window schedules, wall specifications, and area calculations. Original IFC geometry is preserved read-only.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500">Floor Filter:</span>
          <select
            value={selectedStorey}
            onChange={(e) => setSelectedStorey(e.target.value)}
            className="border border-slate-300 bg-white rounded-lg px-3 py-1.5 font-medium text-slate-800"
          >
            <option value="ALL">All Levels ({storeys.length})</option>
            {storeys.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Building Area Summaries */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Building Gross Floor Area</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
            {totalBuildingGrossArea.toFixed(1)} m²
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Net Room Area (IfcSpace)</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
            {totalBuildingNetArea.toFixed(1)} m²
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Architectural Rooms</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
            {elements.filter((e) => e.ifcType === 'IFCSPACE').length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Doors & Windows</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
            {elements.filter((e) => e.ifcType === 'IFCDOOR').length} /{' '}
            {elements.filter((e) => e.ifcType === 'IFCWINDOW').length}
          </div>
        </div>
      </div>

      {/* Floor Plan 2D Vector Projection + Floor-Wise Area Table */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Architectural Floor Plan — {planStorey || 'Level 1'}
            </h3>
            <span className="text-xs text-slate-500">Click any element to inspect</span>
          </div>
          <div className="p-4 bg-slate-50 flex-1 flex items-center justify-center">
            <svg
              viewBox={`${planBounds.minX} ${planBounds.minZ} ${planBounds.width} ${planBounds.height}`}
              className="w-full h-[300px] bg-white border border-slate-200 rounded-lg"
            >
              {planElements.map((el) => {
                const x = el.bbox.min[0];
                const z = el.bbox.min[2];
                const w = Math.max(0.12, el.bbox.max[0] - el.bbox.min[0]);
                const h = Math.max(0.12, el.bbox.max[2] - el.bbox.min[2]);
                const isSelected = el.id === selectedElementId;
                let fill = 'rgba(203, 213, 225, 0.35)';
                let stroke = '#475569';
                if (el.ifcType === 'IFCSPACE') {
                  fill = 'rgba(56, 189, 248, 0.14)';
                  stroke = '#0284c7';
                } else if (el.ifcType === 'IFCSLAB') {
                  fill = 'rgba(241, 245, 249, 0.7)';
                  stroke = '#cbd5e1';
                } else if (el.ifcType === 'IFCDOOR') {
                  fill = '#92400e';
                  stroke = '#78350f';
                } else if (el.ifcType === 'IFCWINDOW' || el.ifcType === 'IFCCURTAINWALL') {
                  fill = '#60a5fa';
                  stroke = '#1d4ed8';
                } else if (el.ifcType.includes('WALL')) {
                  fill = '#334155';
                  stroke = '#0f172a';
                }
                if (isSelected) {
                  fill = '#2563eb';
                  stroke = '#1e3a8a';
                }
                return (
                  <g
                    key={el.id}
                    onClick={() => onSelectElement(el)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={x}
                      y={z}
                      width={w}
                      height={h}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isSelected ? 0.14 : 0.06}
                    />
                    {el.ifcType === 'IFCSPACE' && (
                      <text
                        x={x + w / 2}
                        y={z + h / 2}
                        fontSize={0.55}
                        fill="#0f172a"
                        textAnchor="middle"
                        dominantBaseline="middle"
                      >
                        {el.tag} ({el.area.toFixed(0)}m²)
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Floor-Wise Building Area Breakdown
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Floor Level</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Elev (m)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Rooms</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Net Area (m²)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Gross Slab (m²)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">W / D / Win</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {floorSummaries.map((f) => (
                  <tr
                    key={f.name}
                    onClick={() => setSelectedStorey(f.name)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-2.5 px-3 font-medium text-slate-900">{f.name}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {f.elevation.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{f.rooms}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {f.netRoomArea.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {f.grossArea.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {f.walls} / {f.doors} / {f.windows}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Schedules & Element Search */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
            {(
              [
                ['rooms', 'Room Schedule'],
                ['doors', 'Door Schedule'],
                ['windows', 'Window Schedule'],
                ['walls', 'Wall Info'],
                ['all', 'All Elements'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setScheduleTab(key)}
                className={`px-3 py-1.5 font-medium rounded-md whitespace-nowrap cursor-pointer ${
                  scheduleTab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tag, name, material..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
            />
          </div>
        </div>

        <div className="overflow-x-auto max-h-[380px]">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Tag</th>
                <th className="py-2.5 px-4 font-semibold">Element Name</th>
                <th className="py-2.5 px-4 font-semibold">IFC Type</th>
                <th className="py-2.5 px-4 font-semibold">Floor Level</th>
                <th className="py-2.5 px-4 font-semibold">Material</th>
                <th className="py-2.5 px-4 font-semibold text-right">Dimensions (m)</th>
                <th className="py-2.5 px-4 font-semibold text-right">Area (m²)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {scheduleRows.map((el) => (
                <tr
                  key={el.id}
                  onClick={() => onSelectElement(el)}
                  className={`cursor-pointer transition-colors ${
                    el.id === selectedElementId ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <td className="py-2.5 px-4 font-mono text-slate-700">{el.tag}</td>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{el.name}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-500">{el.ifcType}</td>
                  <td className="py-2.5 px-4 text-slate-600">{el.storey}</td>
                  <td className="py-2.5 px-4 text-slate-600">{el.material}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {el.length.toFixed(2)}×{el.width.toFixed(2)}×{el.height.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                    {el.area.toFixed(2)}
                  </td>
                </tr>
              ))}
              {scheduleRows.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No architectural elements match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
