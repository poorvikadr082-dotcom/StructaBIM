import React from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { exportToExcel, exportToPdf, type ReportSheet } from '../lib/exporters';
import type {
  BimElement,
  BimProject,
  CoordinationClash,
  CostRateItem,
  Discipline,
  ModelRevision,
} from '../types/bim';

interface ReportsPanelProps {
  discipline: Discipline;
  project: BimProject | null;
  revision: ModelRevision | null;
  revisions: ModelRevision[];
  elements: BimElement[];
  costRates: CostRateItem[];
  clashes?: CoordinationClash[];
  analysisSummary?: Array<{ label: string; value: string }>;
}

export const ReportsPanel: React.FC<ReportsPanelProps> = ({
  discipline,
  project,
  revision,
  revisions,
  elements,
  costRates,
  clashes = [],
  analysisSummary = [],
}) => {
  if (!project) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
        Select a project to generate engineering or architectural reports.
      </div>
    );
  }

  const buildReport = (reportId: string): { title: string; sheets: ReportSheet[]; footer?: string } => {
    const unique = Array.from(new Map(elements.map((e) => [e.globalId, e])).values());

    const byType = (pred: (e: BimElement) => boolean) => unique.filter(pred);

    switch (reportId) {
      case 'arch_project':
      case 'struct_model':
        return {
          title:
            discipline === 'architectural'
              ? 'Architectural Project Summary Report'
              : 'Structural BIM Model Report',
          sheets: [
            {
              name: 'Project & Model Overview',
              columns: ['Attribute', 'Value'],
              rows: [
                ['Project Name', project.name],
                ['Location', project.location],
                ['Type', project.buildingType],
                ['Dimensions', `${project.width} x ${project.length} x ${project.height} ${project.units}`],
                ['Active IFC Revision', revision ? `v${revision.version} (${revision.schemaVersion})` : 'None'],
                ['Total Elements', unique.length],
              ],
            },
            {
              name: 'Floor Breakdown',
              columns: ['Storey', 'Elevation (m)', 'Elements'],
              rows: (revision?.storeys || []).map((s) => [
                s.name,
                s.elevation,
                unique.filter((e) => e.storey === s.name).length,
              ]),
            },
          ],
        };

      case 'floor_plan':
        return {
          title: 'Architectural Floor Plan & Spatial Summary',
          sheets: [
            {
              name: 'Floor-Wise Spatial Summary',
              columns: ['Floor Level', 'Elevation (m)', 'Rooms', 'Net Room Area (m²)', 'Walls', 'Doors', 'Windows'],
              rows: (revision?.storeys || []).map((s) => {
                const fl = unique.filter((e) => e.storey === s.name);
                const rooms = fl.filter((e) => e.ifcType === 'IFCSPACE');
                return [
                  s.name,
                  s.elevation,
                  rooms.length,
                  Number(rooms.reduce((a, b) => a + b.area, 0).toFixed(2)),
                  fl.filter((e) => e.ifcType.includes('WALL')).length,
                  fl.filter((e) => e.ifcType === 'IFCDOOR').length,
                  fl.filter((e) => e.ifcType === 'IFCWINDOW').length,
                ];
              }),
            },
          ],
        };

      case 'room_schedule':
        return {
          title: 'Architectural Room Schedule',
          sheets: [
            {
              name: 'Room Schedule',
              columns: ['Tag', 'Room Name', 'Floor Level', 'Length (m)', 'Width (m)', 'Height (m)', 'Area (m²)', 'Volume (m³)'],
              rows: byType((e) => e.ifcType === 'IFCSPACE').map((e) => [
                e.tag,
                e.name,
                e.storey,
                e.length,
                e.width,
                e.height,
                e.area,
                e.volume,
              ]),
            },
          ],
        };

      case 'door_window_schedule':
        return {
          title: 'Door & Window Schedule',
          sheets: [
            {
              name: 'Doors & Windows',
              columns: ['Tag', 'IFC Type', 'Name', 'Floor Level', 'Width (m)', 'Height (m)', 'Area (m²)', 'Material'],
              rows: byType((e) => e.ifcType === 'IFCDOOR' || e.ifcType === 'IFCWINDOW').map((e) => [
                e.tag,
                e.ifcType,
                e.name,
                e.storey,
                e.length,
                e.height,
                e.area,
                e.material,
              ]),
            },
          ],
        };

      case 'beam_schedule':
        return {
          title: 'Structural Beam Schedule',
          sheets: [
            {
              name: 'Beam Schedule',
              columns: ['Tag', 'Name', 'Floor Level', 'Span (m)', 'Width (m)', 'Depth (m)', 'Volume (m³)', 'Material'],
              rows: byType((e) => e.ifcType === 'IFCBEAM').map((e) => [
                e.tag,
                e.name,
                e.storey,
                e.length,
                e.width,
                e.height,
                e.volume,
                e.material,
              ]),
            },
          ],
        };

      case 'column_schedule':
        return {
          title: 'Structural Column Schedule',
          sheets: [
            {
              name: 'Column Schedule',
              columns: ['Tag', 'Name', 'Floor Level', 'Width (m)', 'Depth (m)', 'Height (m)', 'Volume (m³)', 'Material'],
              rows: byType((e) => e.ifcType === 'IFCCOLUMN').map((e) => [
                e.tag,
                e.name,
                e.storey,
                e.length,
                e.width,
                e.height,
                e.volume,
                e.material,
              ]),
            },
          ],
        };

      case 'slab_schedule':
        return {
          title: 'Structural Slab Schedule',
          sheets: [
            {
              name: 'Slab Schedule',
              columns: ['Tag', 'Name', 'Floor Level', 'Length (m)', 'Width (m)', 'Thickness (m)', 'Area (m²)', 'Volume (m³)', 'Material'],
              rows: byType((e) => e.ifcType === 'IFCSLAB').map((e) => [
                e.tag,
                e.name,
                e.storey,
                e.length,
                e.width,
                e.height,
                e.area,
                e.volume,
                e.material,
              ]),
            },
          ],
        };

      case 'foundation_schedule':
        return {
          title: 'Foundation Schedule',
          sheets: [
            {
              name: 'Foundation Schedule',
              columns: ['Tag', 'Name', 'Floor Level', 'Length (m)', 'Width (m)', 'Depth (m)', 'Volume (m³)', 'Material'],
              rows: byType((e) => e.ifcType === 'IFCFOOTING' || e.ifcType === 'IFCPILE').map((e) => [
                e.tag,
                e.name,
                e.storey,
                e.length,
                e.width,
                e.height,
                e.volume,
                e.material,
              ]),
            },
          ],
        };

      case 'struct_analysis':
        return {
          title: 'Structural Analysis & Verification Report',
          sheets: [
            {
              name: 'Calculation Results',
              columns: ['Parameter / Check', 'Value'],
              rows:
                analysisSummary.length > 0
                  ? analysisSummary.map((s) => [s.label, s.value])
                  : [['Status', 'Open Structural Analysis tab and select a beam or column to export active calculation sheet.']],
            },
          ],
          footer:
            'Preliminary structural engineering calculations. Safety-critical design verification requires qualified structural engineer review and seal.',
        };

      case 'quantity_report': {
        const cats = new Map<string, { cnt: number; area: number; vol: number }>();
        unique.forEach((e) => {
          const cur = cats.get(e.category) || { cnt: 0, area: 0, vol: 0 };
          cur.cnt += 1;
          cur.area += e.area;
          cur.vol += e.volume;
          cats.set(e.category, cur);
        });
        return {
          title: `${discipline === 'architectural' ? 'Architectural' : 'Structural'} Quantity Report`,
          sheets: [
            {
              name: 'Quantity Summary',
              columns: ['Category', 'Count', 'Area (m²)', 'Volume (m³)'],
              rows: Array.from(cats.entries()).map(([cat, v]) => [
                cat,
                v.cnt,
                Number(v.area.toFixed(2)),
                Number(v.vol.toFixed(3)),
              ]),
            },
          ],
        };
      }

      case 'cost_report': {
        const activeCurrency = project.currency || 'USD';
        const rateMap = new Map(costRates.map((r) => [r.category, r]));
        const cats = new Map<string, { cnt: number; area: number; vol: number }>();
        unique.forEach((e) => {
          const cur = cats.get(e.category) || { cnt: 0, area: 0, vol: 0 };
          cur.cnt += 1;
          cur.area += e.area;
          cur.vol += e.volume;
          cats.set(e.category, cur);
        });
        return {
          title: `${discipline === 'architectural' ? 'Architectural' : 'Structural'} Cost Report (${activeCurrency})`,
          sheets: [
            {
              name: `BOQ Cost Report (${activeCurrency})`,
              columns: [
                'Category',
                'Qty',
                'Unit',
                `Mat Rate (${activeCurrency})`,
                `Lab Rate (${activeCurrency})`,
                `Equip Rate (${activeCurrency})`,
                `Total (${activeCurrency})`,
                'Source',
              ],
              rows: Array.from(cats.entries()).map(([cat, v]) => {
                const r = rateMap.get(cat);
                const unit = r?.unit || 'ea';
                const qty = unit === 'm³' ? v.vol : unit === 'm²' ? v.area : v.cnt;
                const tot = qty * ((r?.materialRate || 0) + (r?.labourRate || 0) + (r?.equipmentRate || 0));
                return [
                  cat,
                  Number(qty.toFixed(2)),
                  unit,
                  r?.materialRate || 0,
                  r?.labourRate || 0,
                  r?.equipmentRate || 0,
                  Number(tot.toFixed(2)),
                  r?.rateSource || 'Unconfigured',
                ];
              }),
            },
          ],
        };
      }

      case 'clash_report':
      case 'ai_solution_report':
        return {
          title:
            reportId === 'clash_report'
              ? 'Coordination Clash Report'
              : 'AI Clash Solution & Engineer Review Report',
          sheets: [
            {
              name: 'Clashes & Solutions',
              columns: [
                'Clash ID',
                'Severity',
                'Status',
                'Structural Element',
                'Architectural Element',
                'Location (m)',
                'AI Recommendation',
                'Reviewed By',
              ],
              rows: clashes.map((c) => [
                c.clashCode,
                c.severity,
                c.status,
                c.structElementName,
                c.archElementName,
                c.location.join(', '),
                c.aiRecommendation || 'Pending AI Analysis',
                c.reviewedBy || 'Pending Review',
              ]),
            },
          ],
        };

      default:
        return {
          title: 'Model Revision History Report',
          sheets: [
            {
              name: 'Model Revisions',
              columns: ['Version', 'File Name', 'Schema', 'Elements', 'Storeys', 'Uploaded By', 'Date', 'Notes'],
              rows: revisions.map((r) => [
                `v${r.version}`,
                r.fileName,
                r.schemaVersion,
                r.elementCount,
                r.storeyCount,
                r.uploadedBy,
                new Date(r.createdAt).toLocaleDateString(),
                r.notes,
              ]),
            },
          ],
        };
    }
  };

  const reportDefinitions =
    discipline === 'architectural'
      ? [
          { id: 'arch_project', name: 'Architectural Project Report', desc: 'Project metadata, dimensions, units, and floor inventory.' },
          { id: 'floor_plan', name: 'Floor Plan Report', desc: 'Floor-by-floor space counts, net areas, walls, doors, and windows.' },
          { id: 'room_schedule', name: 'Room Schedule', desc: 'Complete IfcSpace schedule with net floor areas and volumes.' },
          { id: 'door_window_schedule', name: 'Door & Window Schedule', desc: 'All doors and glazed openings with dimensions and materials.' },
          { id: 'quantity_report', name: 'Architectural Quantity Report', desc: 'Deduplicated element quantities across all categories.' },
          { id: 'cost_report', name: 'Architectural Cost Report', desc: 'BOQ cost summary from user-configured material and labour rates.' },
          { id: 'revision_report', name: 'Model Revision Report', desc: 'Preserved IFC version history and element diff audit trail.' },
        ]
      : [
          { id: 'struct_model', name: 'Structural Model Report', desc: 'Structural system overview, levels, and total member inventory.' },
          { id: 'beam_schedule', name: 'Beam Schedule', desc: 'All structural beams with spans, cross-sections, volumes, and steel grades.' },
          { id: 'column_schedule', name: 'Column Schedule', desc: 'All structural columns by level with cross-sections and concrete grades.' },
          { id: 'slab_schedule', name: 'Slab Schedule', desc: 'Structural floor slabs with thicknesses, areas, and concrete volumes.' },
          { id: 'foundation_schedule', name: 'Foundation Schedule', desc: 'Spread footings and pile foundations with concrete volumes.' },
          { id: 'struct_analysis', name: 'Structural Analysis Report', desc: 'Active beam/column reaction, shear, moment, deflection, and axial load checks.' },
          { id: 'quantity_report', name: 'Structural Quantity Report', desc: 'Concrete volumes, steel member counts, and floor quantities.' },
          { id: 'cost_report', name: 'Structural Cost Report', desc: 'Concrete, structural material, labour, and equipment cost BOQ.' },
          { id: 'clash_report', name: 'Clash Report', desc: 'Detected architectural-structural coordination clashes from Model Coordination.' },
          { id: 'ai_solution_report', name: 'AI Solution Report', desc: 'AI-generated clash recommendations, alternatives, and engineer review status.' },
          { id: 'revision_report', name: 'Model Revision Report', desc: 'Structural IFC version history and added/deleted/modified tracking.' },
        ];

  const handleDownloadPdf = (id: string) => {
    const rep = buildReport(id);
    exportToPdf({
      fileName: `${project.name.replace(/\s+/g, '_')}_${id}.pdf`,
      title: rep.title,
      subtitle: `${project.name} · ${revision ? `Revision v${revision.version}` : 'No IFC loaded'}`,
      metadata: [
        ['Location', project.location || 'Unspecified'],
        ['Units', project.units],
        ['Currency', project.currency || 'USD'],
        ['Generated', new Date().toLocaleString()],
      ],
      tables: rep.sheets,
      footerNote: rep.footer,
    });
  };

  const handleDownloadExcel = (id: string) => {
    const rep = buildReport(id);
    exportToExcel(`${project.name.replace(/\s+/g, '_')}_${id}.xlsx`, rep.sheets);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold text-slate-900">
          {discipline === 'architectural' ? 'Architectural Reports' : 'Structural Engineering Reports'}
        </h2>
        <p className="text-sm text-slate-500 mt-0.5">
          Generate live PDF and Excel schedules, quantity takeoffs, cost BOQs, and revision audits from parsed IFC data.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {reportDefinitions.map((rep) => (
          <div
            key={rep.id}
            className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-4"
          >
            <div>
              <div className="flex items-center gap-2 text-slate-900 font-display text-sm font-semibold">
                <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                <span>{rep.name}</span>
              </div>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">{rep.desc}</p>
            </div>
            <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => handleDownloadPdf(rep.id)}
                className="flex-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadExcel(rep.id)}
                className="flex-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
