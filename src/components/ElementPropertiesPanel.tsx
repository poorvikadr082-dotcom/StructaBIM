import React from 'react';
import { Box, Layers, Tag } from 'lucide-react';
import type { BimElement, Discipline } from '../types/bim';

interface ElementPropertiesPanelProps {
  element: BimElement | null;
  discipline: Discipline;
  units: string;
}

export const ElementPropertiesPanel: React.FC<ElementPropertiesPanelProps> = ({
  element,
  discipline,
  units,
}) => {
  if (!element) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-5 h-full flex flex-col justify-center items-center text-center">
        <Box className="w-8 h-8 text-slate-300 mb-2" />
        <p className="font-display text-sm font-semibold text-slate-800">No Element Selected</p>
        <p className="text-xs text-slate-500 mt-1 max-w-[220px]">
          Click any {discipline === 'architectural' ? 'wall, door, window, room, slab, or stair' : 'beam, column, slab, footing, or framing member'} in the 3D viewer or table to inspect its extracted IFC properties.
        </p>
      </div>
    );
  }

  const lengthLabel = units === 'millimeters' ? 'mm' : units === 'feet' ? 'ft' : 'm';
  const factor = units === 'millimeters' ? 1000 : units === 'feet' ? 3.28084 : 1;
  const fmtDim = (m: number) => `${(m * factor).toFixed(units === 'millimeters' ? 0 : 3)} ${lengthLabel}`;

  const missingFlags: string[] = [];
  if (!element.material || element.material === 'Unspecified') missingFlags.push('Material unspecified');
  if (element.volume <= 0) missingFlags.push('Net volume unavailable');
  if (Object.keys(element.properties).length === 0) missingFlags.push('No IFC Pset attributes');

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col h-full">
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-mono text-slate-500">{element.ifcType}</span>
          <span className="text-xs font-mono text-slate-500">#{element.expressID}</span>
        </div>
        <h3 className="font-display text-sm font-semibold text-slate-900 mt-1 leading-snug">
          {element.name}
        </h3>
        <div className="flex items-center gap-2 text-xs text-slate-500 mt-1">
          <span>{element.category}</span>
          <span aria-hidden="true">·</span>
          <span>{element.storey}</span>
        </div>
      </div>

      <div className="p-4 overflow-y-auto space-y-4 flex-1 text-xs">
        {missingFlags.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-amber-900">
            <p className="font-medium">Missing IFC Properties</p>
            <p className="text-amber-700 mt-0.5">{missingFlags.join(' · ')}</p>
          </div>
        )}

        <div>
          <h4 className="font-semibold text-slate-700 mb-2 flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5 text-slate-400" />
            <span>Identification & Spatial Context</span>
          </h4>
          <dl className="grid grid-cols-2 gap-y-1.5 gap-x-3 border-t border-slate-100 pt-2">
            <dt className="text-slate-500">Element Tag</dt>
            <dd className="font-mono text-slate-900 text-right truncate">{element.tag}</dd>
            <dt className="text-slate-500">IFC GlobalId</dt>
            <dd className="font-mono text-slate-900 text-right truncate" title={element.globalId}>
              {element.globalId}
            </dd>
            <dt className="text-slate-500">Floor Level</dt>
            <dd className="text-slate-900 text-right">{element.storey}</dd>
            <dt className="text-slate-500">Level Elevation</dt>
            <dd className="font-mono tabular-nums text-slate-900 text-right">
              {element.elevation.toFixed(2)} m
            </dd>
            <dt className="text-slate-500">Material</dt>
            <dd className="text-slate-900 text-right">{element.material}</dd>
          </dl>
        </div>

        <div>
          <h4 className="font-semibold text-slate-700 mb-2 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-slate-400" />
            <span>Geometry & Quantities</span>
          </h4>
          <dl className="grid grid-cols-2 gap-y-1.5 gap-x-3 border-t border-slate-100 pt-2">
            <dt className="text-slate-500">Length</dt>
            <dd className="font-mono tabular-nums text-slate-900 text-right">
              {fmtDim(element.length)}
            </dd>
            <dt className="text-slate-500">Width / Thickness</dt>
            <dd className="font-mono tabular-nums text-slate-900 text-right">
              {fmtDim(element.width)}
            </dd>
            <dt className="text-slate-500">Height / Depth</dt>
            <dd className="font-mono tabular-nums text-slate-900 text-right">
              {fmtDim(element.height)}
            </dd>
            {discipline === 'structural' && (
              <>
                <dt className="text-slate-500">Cross-Section</dt>
                <dd className="font-mono tabular-nums text-slate-900 text-right">
                  {(element.width * 1000).toFixed(0)} × {(element.height * 1000).toFixed(0)} mm
                </dd>
              </>
            )}
            <dt className="text-slate-500">Area</dt>
            <dd className="font-mono tabular-nums text-slate-900 text-right">
              {element.area > 0 ? `${element.area.toFixed(2)} m²` : 'N/A'}
            </dd>
            <dt className="text-slate-500">Volume</dt>
            <dd className="font-mono tabular-nums text-slate-900 text-right">
              {element.volume > 0 ? `${element.volume.toFixed(3)} m³` : 'N/A'}
            </dd>
          </dl>
        </div>

        <div>
          <h4 className="font-semibold text-slate-700 mb-1.5">World Bounding Box (m)</h4>
          <div className="font-mono tabular-nums text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2 space-y-0.5">
            <div>Min: [{element.bbox.min.map((n) => n.toFixed(2)).join(', ')}]</div>
            <div>Max: [{element.bbox.max.map((n) => n.toFixed(2)).join(', ')}]</div>
          </div>
        </div>

        {Object.entries(element.properties).map(([psetName, props]) => (
          <div key={psetName}>
            <h4 className="font-semibold text-slate-700 mb-1.5">{psetName}</h4>
            <dl className="grid grid-cols-2 gap-y-1.5 gap-x-3 border-t border-slate-100 pt-2">
              {Object.entries(props).map(([k, v]) => (
                <React.Fragment key={k}>
                  <dt className="text-slate-500 truncate" title={k}>
                    {k}
                  </dt>
                  <dd className="font-mono tabular-nums text-slate-900 text-right truncate" title={String(v)}>
                    {String(v)}
                  </dd>
                </React.Fragment>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </div>
  );
};
