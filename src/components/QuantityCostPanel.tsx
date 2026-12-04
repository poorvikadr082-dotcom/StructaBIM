import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Calculator,
  Coins,
  Download,
  FileSpreadsheet,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { fetchCostRates, saveCostRates, updateProject } from '../lib/api';
import {
  formatCurrency,
  formatCurrencyAsciiSafe,
  getAllCurrencies,
  getCurrencySymbol,
  getPopularCurrencies,
} from '../lib/currencies';
import { exportToExcel, exportToPdf } from '../lib/exporters';
import type { BimElement, BimProject, CostRateItem, Discipline, ModelRevision } from '../types/bim';

interface QuantityCostPanelProps {
  discipline: Discipline;
  project: BimProject | null;
  revision: ModelRevision | null;
  elements: BimElement[];
  onCurrencyChanged?: () => Promise<void> | void;
}

interface ComparisonCurrencyEntry {
  code: string;
  fxRate: string; // 1 unit of active currency = fxRate units of target currency
}

export const QuantityCostPanel: React.FC<QuantityCostPanelProps> = ({
  discipline,
  project,
  revision,
  elements,
  onCurrencyChanged,
}) => {
  const [rates, setRates] = useState<CostRateItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [switchingCurrency, setSwitchingCurrency] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'qto' | 'cost'>('qto');
  const [currency, setCurrency] = useState<string>(project?.currency || 'USD');
  const [currencyFilter, setCurrencyFilter] = useState<string>('');
  const [pendingConversion, setPendingConversion] = useState<{
    fromCurrency: string;
    toCurrency: string;
  } | null>(null);
  const [conversionFactor, setConversionFactor] = useState<string>('1.0');

  const [comparisonCurrencies, setComparisonCurrencies] = useState<ComparisonCurrencyEntry[]>([
    { code: 'EUR', fxRate: '' },
    { code: 'GBP', fxRate: '' },
    { code: 'INR', fxRate: '' },
    { code: 'AED', fxRate: '' },
  ]);
  const [newTargetCurrency, setNewTargetCurrency] = useState<string>('JPY');
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const popularCurrencies = useMemo(() => getPopularCurrencies(), []);
  const allCurrencies = useMemo(() => getAllCurrencies(), []);

  const filteredAllCurrencies = useMemo(() => {
    const q = currencyFilter.trim().toLowerCase();
    if (!q) return allCurrencies;
    return allCurrencies.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.symbol.toLowerCase().includes(q),
    );
  }, [allCurrencies, currencyFilter]);

  useEffect(() => {
    setCurrency(project?.currency || 'USD');
    setPendingConversion(null);
  }, [project?.id, project?.currency]);

  // Deduplicate strictly by GlobalId to guarantee zero double counting
  const uniqueElements = useMemo(() => {
    const map = new Map<string, BimElement>();
    for (const el of elements) {
      if (!map.has(el.globalId)) map.set(el.globalId, el);
    }
    return Array.from(map.values());
  }, [elements]);

  useEffect(() => {
    if (!project) return;
    fetchCostRates(project.id)
      .then((rows) => setRates(rows))
      .catch(() => setRates([]));
  }, [project, revision]);

  // Element-wise category takeoff
  const categoryTakeoff = useMemo(() => {
    const groups = new Map<
      string,
      {
        category: string;
        count: number;
        totalArea: number;
        totalVolume: number;
        totalLength: number;
        unit: string;
        billableQty: number;
      }
    >();

    for (const el of uniqueElements) {
      const existing = groups.get(el.category) || {
        category: el.category,
        count: 0,
        totalArea: 0,
        totalVolume: 0,
        totalLength: 0,
        unit: 'ea',
        billableQty: 0,
      };
      existing.count += 1;
      existing.totalArea += el.area;
      existing.totalVolume += el.volume;
      existing.totalLength += el.length;

      let unit = 'ea';
      if (
        el.category.includes('Wall') ||
        el.category.includes('Slab') ||
        el.category.includes('Room') ||
        el.category.includes('Ceiling') ||
        el.category.includes('Roof')
      ) {
        unit = 'm²';
      }
      if (
        discipline === 'structural' &&
        (el.category === 'Beams' ||
          el.category === 'Columns' ||
          el.category === 'Foundations' ||
          el.category === 'Structural Slabs' ||
          el.category === 'Structural Framing')
      ) {
        unit = 'm³';
      }
      existing.unit = unit;
      existing.billableQty =
        unit === 'm³'
          ? Number(existing.totalVolume.toFixed(3))
          : unit === 'm²'
          ? Number(existing.totalArea.toFixed(2))
          : existing.count;

      groups.set(el.category, existing);
    }
    return Array.from(groups.values()).sort((a, b) => a.category.localeCompare(b.category));
  }, [uniqueElements, discipline]);

  // Floor-wise takeoff & cost
  const floorTakeoff = useMemo(() => {
    const rateByCat = new Map(rates.map((r) => [r.category, r]));
    const floors = new Map<
      string,
      {
        storey: string;
        elevation: number;
        count: number;
        area: number;
        volume: number;
        materialCost: number;
        labourCost: number;
        equipmentCost: number;
        totalCost: number;
      }
    >();

    for (const el of uniqueElements) {
      const f = floors.get(el.storey) || {
        storey: el.storey,
        elevation: el.elevation,
        count: 0,
        area: 0,
        volume: 0,
        materialCost: 0,
        labourCost: 0,
        equipmentCost: 0,
        totalCost: 0,
      };
      f.count += 1;
      f.area += el.area;
      f.volume += el.volume;

      const rate = rateByCat.get(el.category);
      if (rate) {
        const qty =
          rate.unit === 'm³' ? el.volume : rate.unit === 'm²' ? el.area : 1;
        const mCost = qty * rate.materialRate;
        const lCost = qty * rate.labourRate;
        const eCost = qty * rate.equipmentRate;
        f.materialCost += mCost;
        f.labourCost += lCost;
        f.equipmentCost += eCost;
        f.totalCost += mCost + lCost + eCost;
      }

      floors.set(el.storey, f);
    }

    return Array.from(floors.values()).sort((a, b) => a.elevation - b.elevation);
  }, [uniqueElements, rates]);

  // Material-wise takeoff
  const materialTakeoff = useMemo(() => {
    const map = new Map<string, { material: string; count: number; area: number; volume: number }>();
    for (const el of uniqueElements) {
      const cur = map.get(el.material) || { material: el.material, count: 0, area: 0, volume: 0 };
      cur.count += 1;
      cur.area += el.area;
      cur.volume += el.volume;
      map.set(el.material, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.volume - a.volume);
  }, [uniqueElements]);

  const boqRows = useMemo(() => {
    const rateByCat = new Map(rates.map((r) => [r.category, r]));
    return categoryTakeoff.map((cat, idx) => {
      const rate = rateByCat.get(cat.category);
      const matRate = rate?.materialRate || 0;
      const labRate = rate?.labourRate || 0;
      const eqRate = rate?.equipmentRate || 0;
      const matCost = cat.billableQty * matRate;
      const labCost = cat.billableQty * labRate;
      const eqCost = cat.billableQty * eqRate;
      const total = matCost + labCost + eqCost;
      return {
        itemNo: `BOQ-${String(idx + 1).padStart(2, '0')}`,
        category: cat.category,
        unit: rate?.unit || cat.unit,
        quantity: cat.billableQty,
        materialRate: matRate,
        labourRate: labRate,
        equipmentRate: eqRate,
        materialCost: matCost,
        labourCost: labCost,
        equipmentCost: eqCost,
        totalCost: total,
        rateSource: rate?.rateSource || 'Unconfigured',
      };
    });
  }, [categoryTakeoff, rates]);

  const grandTotals = useMemo(() => {
    return boqRows.reduce(
      (acc, r) => ({
        material: acc.material + r.materialCost,
        labour: acc.labour + r.labourCost,
        equipment: acc.equipment + r.equipmentCost,
        total: acc.total + r.totalCost,
      }),
      { material: 0, labour: 0, equipment: 0, total: 0 },
    );
  }, [boqRows]);

  const unconfiguredCount = boqRows.filter(
    (r) => r.materialRate === 0 && r.labourRate === 0 && r.equipmentRate === 0,
  ).length;

  const hasConfiguredRates = rates.some(
    (r) => r.materialRate > 0 || r.labourRate > 0 || r.equipmentRate > 0,
  );

  const currencySymbol = getCurrencySymbol(currency);

  const handleCurrencySwitch = async (nextCode: string) => {
    const normalized = nextCode.toUpperCase();
    if (!normalized || normalized === currency) return;
    const prevCurrency = currency;
    setCurrency(normalized);
    setMessage(`Active project currency switched to ${normalized} (${getCurrencySymbol(normalized)}).`);

    if (hasConfiguredRates) {
      setPendingConversion({ fromCurrency: prevCurrency, toCurrency: normalized });
      setConversionFactor('1.0');
    }

    if (project) {
      setSwitchingCurrency(true);
      try {
        await updateProject(project.id, { currency: normalized });
        await onCurrencyChanged?.();
      } finally {
        setSwitchingCurrency(false);
      }
    }
  };

  const handleApplyConversionFactor = async () => {
    const factor = Number(conversionFactor);
    if (!Number.isFinite(factor) || factor <= 0 || !pendingConversion) return;

    const convertedRates = rates.map((r) => ({
      ...r,
      materialRate: Number((r.materialRate * factor).toFixed(2)),
      labourRate: Number((r.labourRate * factor).toFixed(2)),
      equipmentRate: Number((r.equipmentRate * factor).toFixed(2)),
      rateSource:
        r.materialRate > 0 || r.labourRate > 0 || r.equipmentRate > 0
          ? `Converted ${pendingConversion.fromCurrency}→${pendingConversion.toCurrency} (@ ${factor})`
          : r.rateSource,
      updatedAt: new Date().toISOString(),
    }));
    setRates(convertedRates);
    setPendingConversion(null);

    if (project) {
      setSaving(true);
      try {
        await saveCostRates(project.id, discipline, convertedRates);
        setMessage(
          `Converted unit rates by ${factor} (${pendingConversion.fromCurrency} → ${pendingConversion.toCurrency}) and saved.`,
        );
      } finally {
        setSaving(false);
      }
    }
  };

  const updateRateField = (
    category: string,
    field: 'materialRate' | 'labourRate' | 'equipmentRate' | 'rateSource',
    val: number | string,
  ) => {
    setRates((prev) => {
      const existing = prev.find((r) => r.category === category);
      if (existing) {
        return prev.map((r) =>
          r.category === category
            ? {
                ...r,
                [field]: val,
                rateSource:
                  field === 'rateSource'
                    ? String(val)
                    : r.rateSource.includes('Unconfigured')
                    ? 'User Configured'
                    : r.rateSource,
              }
            : r,
        );
      }
      const takeoff = categoryTakeoff.find((c) => c.category === category);
      return [
        ...prev,
        {
          id: `rate_new_${category}`,
          projectId: project?.id || '',
          discipline,
          category,
          unit: takeoff?.unit || 'ea',
          materialRate: field === 'materialRate' ? Number(val) : 0,
          labourRate: field === 'labourRate' ? Number(val) : 0,
          equipmentRate: field === 'equipmentRate' ? Number(val) : 0,
          rateSource: 'User Configured',
          updatedAt: new Date().toISOString(),
        },
      ];
    });
  };

  const handleSaveRates = async () => {
    if (!project) return;
    setSaving(true);
    setMessage(null);
    try {
      await saveCostRates(project.id, discipline, rates);
      setMessage(`User-configured ${currency} rates saved to project database.`);
      await onCurrencyChanged?.();
    } finally {
      setSaving(false);
    }
  };

  const handleImportCsv = async (file: File) => {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return;
    const next = [...rates];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim());
      if (cols.length < 4) continue;
      const [cat, unit, matStr, labStr, eqStr = '0', source = 'CSV Rate Schedule'] = cols;
      const idx = next.findIndex((r) => r.category.toLowerCase() === cat.toLowerCase());
      const item: CostRateItem = {
        id: idx >= 0 ? next[idx].id : `rate_${project?.id}_${cat}`,
        projectId: project?.id || '',
        discipline,
        category: idx >= 0 ? next[idx].category : cat,
        unit: unit || (idx >= 0 ? next[idx].unit : 'ea'),
        materialRate: Math.max(0, Number(matStr) || 0),
        labourRate: Math.max(0, Number(labStr) || 0),
        equipmentRate: Math.max(0, Number(eqStr) || 0),
        rateSource: source,
        updatedAt: new Date().toISOString(),
      };
      if (idx >= 0) next[idx] = item;
      else next.push(item);
    }
    setRates(next);
    setMessage(`Imported ${currency} rates from ${file.name}. Click Save Rates to persist.`);
  };

  const multiCurrencyRows = useMemo(() => {
    return comparisonCurrencies
      .filter((entry) => entry.code !== currency)
      .map((entry) => {
        const fx = Number(entry.fxRate);
        const validFx = Number.isFinite(fx) && fx > 0 ? fx : null;
        return {
          code: entry.code,
          symbol: getCurrencySymbol(entry.code),
          name: allCurrencies.find((c) => c.code === entry.code)?.name || entry.code,
          fxRate: entry.fxRate,
          validFx,
          material: validFx ? grandTotals.material * validFx : null,
          labour: validFx ? grandTotals.labour * validFx : null,
          equipment: validFx ? grandTotals.equipment * validFx : null,
          total: validFx ? grandTotals.total * validFx : null,
        };
      });
  }, [comparisonCurrencies, currency, allCurrencies, grandTotals]);

  const handleAddComparisonCurrency = () => {
    if (!newTargetCurrency) return;
    if (comparisonCurrencies.some((c) => c.code === newTargetCurrency)) return;
    setComparisonCurrencies((prev) => [...prev, { code: newTargetCurrency, fxRate: '' }]);
  };

  const handleExportExcel = () => {
    if (!project) return;
    const sheets = [
      {
        name: 'Element Quantity Takeoff',
        columns: ['Category', 'Count', 'Unit', 'Billable Quantity', 'Total Area (m²)', 'Total Volume (m³)'],
        rows: categoryTakeoff.map((c) => [
          c.category,
          c.count,
          c.unit,
          c.billableQty,
          Number(c.totalArea.toFixed(2)),
          Number(c.totalVolume.toFixed(3)),
        ]),
      },
      {
        name: 'Floor-Wise Summary',
        columns: ['Floor Level', 'Elements', 'Area (m²)', 'Volume (m³)', `Floor Cost (${currency})`],
        rows: floorTakeoff.map((f) => [
          f.storey,
          f.count,
          Number(f.area.toFixed(2)),
          Number(f.volume.toFixed(3)),
          Number(f.totalCost.toFixed(2)),
        ]),
      },
      {
        name: 'Bill of Quantities (BOQ)',
        columns: [
          'BOQ Item',
          'Category',
          'Qty',
          'Unit',
          `Material Rate (${currency})`,
          `Labour Rate (${currency})`,
          `Equipment Rate (${currency})`,
          `Total Cost (${currency})`,
          'Rate Source',
        ],
        rows: boqRows.map((b) => [
          b.itemNo,
          b.category,
          b.quantity,
          b.unit,
          b.materialRate,
          b.labourRate,
          b.equipmentRate,
          Number(b.totalCost.toFixed(2)),
          b.rateSource,
        ]),
      },
    ];

    const configuredComparisons = multiCurrencyRows.filter((r) => r.validFx !== null);
    if (configuredComparisons.length > 0) {
      sheets.push({
        name: 'Multi-Currency Cost Summary',
        columns: [
          'Currency',
          `FX Rate (1 ${currency})`,
          'Material Cost',
          'Labour Cost',
          'Equipment Cost',
          'Grand Total',
        ],
        rows: [
          [
            currency,
            1,
            Number(grandTotals.material.toFixed(2)),
            Number(grandTotals.labour.toFixed(2)),
            Number(grandTotals.equipment.toFixed(2)),
            Number(grandTotals.total.toFixed(2)),
          ],
          ...configuredComparisons.map((r) => [
            r.code,
            r.validFx || 0,
            Number((r.material || 0).toFixed(2)),
            Number((r.labour || 0).toFixed(2)),
            Number((r.equipment || 0).toFixed(2)),
            Number((r.total || 0).toFixed(2)),
          ]),
        ],
      });
    }

    exportToExcel(`${project.name.replace(/\s+/g, '_')}_${discipline}_QTO_BOQ_${currency}.xlsx`, sheets);
  };

  const handleExportPdf = () => {
    if (!project) return;
    const tables = [
      {
        name: `Bill of Quantities & Cost Summary (${currency})`,
        columns: [
          'Item',
          'Category',
          'Qty',
          'Unit',
          `Mat Rate (${currency})`,
          `Lab Rate (${currency})`,
          `Equip Rate (${currency})`,
          `Total (${currency})`,
          'Source',
        ],
        rows: boqRows.map((b) => [
          b.itemNo,
          b.category,
          b.quantity,
          b.unit,
          b.materialRate.toFixed(2),
          b.labourRate.toFixed(2),
          b.equipmentRate.toFixed(2),
          b.totalCost.toFixed(2),
          b.rateSource,
        ]),
      },
      {
        name: `Floor-Wise Quantities & Costs (${currency})`,
        columns: ['Floor Level', 'Elements', 'Area (m²)', 'Volume (m³)', `Estimated Cost (${currency})`],
        rows: floorTakeoff.map((f) => [
          f.storey,
          f.count,
          f.area.toFixed(2),
          f.volume.toFixed(3),
          f.totalCost.toFixed(2),
        ]),
      },
    ];

    const configuredComparisons = multiCurrencyRows.filter((r) => r.validFx !== null);
    if (configuredComparisons.length > 0) {
      tables.push({
        name: 'Multi-Currency Cost Estimates',
        columns: ['Currency', `Rate per 1 ${currency}`, 'Material', 'Labour', 'Equipment', 'Total'],
        rows: configuredComparisons.map((r) => [
          r.code,
          String(r.validFx),
          formatCurrencyAsciiSafe(r.material || 0, r.code),
          formatCurrencyAsciiSafe(r.labour || 0, r.code),
          formatCurrencyAsciiSafe(r.equipment || 0, r.code),
          formatCurrencyAsciiSafe(r.total || 0, r.code),
        ]),
      });
    }

    exportToPdf({
      fileName: `${project.name.replace(/\s+/g, '_')}_${discipline}_QTO_BOQ_${currency}.pdf`,
      title: `${discipline === 'architectural' ? 'Architectural' : 'Structural'} Quantity Takeoff & Cost BOQ`,
      subtitle: `${project.name} · Currency: ${currency} · Revision v${revision?.version ?? 0} (${revision?.fileName ?? 'No IFC'})`,
      metadata: [
        ['Unique BIM Elements', `${uniqueElements.length} (deduplicated by IFC GlobalId)`],
        ['Active Currency', currency],
        ['Total Material Cost', formatCurrencyAsciiSafe(grandTotals.material, currency)],
        ['Total Labour Cost', formatCurrencyAsciiSafe(grandTotals.labour, currency)],
        ['Grand Total Estimate', formatCurrencyAsciiSafe(grandTotals.total, currency)],
      ],
      tables,
      footerNote:
        'Quantities computed directly from unique IFC GlobalId elements to prevent double counting. Unit rates and FX rates are strictly user-configured.',
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            {discipline === 'architectural'
              ? 'Architectural Quantity Takeoff & Cost Estimation'
              : 'Structural Quantity Takeoff & Cost Estimation'}
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Quantities derived directly from {uniqueElements.length} unique IFC GlobalIds (zero double counting). Switch between any ISO 4217 world currency below.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 bg-slate-100 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('qto')}
              className={`px-3 py-1.5 font-medium rounded-md cursor-pointer ${
                activeTab === 'qto' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Quantity Takeoff
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('cost')}
              className={`px-3 py-1.5 font-medium rounded-md cursor-pointer ${
                activeTab === 'cost' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Cost & BOQ Rates ({currency})
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
        </div>
      </div>

      {/* Global Currency Switcher Bar (Always Visible for Instant Switching) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-xs">
          <Coins className="w-4 h-4 text-slate-600 shrink-0" />
          <div>
            <div className="font-semibold text-slate-900">
              Active Cost Estimation Currency: {currency} ({currencySymbol})
            </div>
            <div className="text-slate-500">
              Supports all {allCurrencies.length} ISO 4217 world currencies across BOQ rates, floor costs, and PDF/Excel reports.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="text"
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value)}
            placeholder="Filter code or name (e.g. INR, EUR)"
            className="w-48 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-slate-900"
          />
          <select
            aria-label="Switch Project Currency"
            disabled={switchingCurrency}
            value={currency}
            onChange={(e) => handleCurrencySwitch(e.target.value)}
            className="min-w-[230px] border border-slate-300 bg-white rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900"
          >
            {!currencyFilter.trim() && (
              <optgroup label="Popular Currencies">
                {popularCurrencies.map((c) => (
                  <option key={`pop-${c.code}`} value={c.code}>
                    {c.code} ({c.symbol}) — {c.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={`All World Currencies (${filteredAllCurrencies.length})`}>
              {filteredAllCurrencies.map((c) => (
                <option key={`all-${c.code}`} value={c.code}>
                  {c.code} ({c.symbol}) — {c.name}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
      </div>

      {/* Optional User-Defined Rate Conversion Prompt After Switching Currency */}
      {pendingConversion && (
        <div className="bg-slate-900 text-slate-100 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <ArrowRightLeft className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Switched currency from <strong>{pendingConversion.fromCurrency}</strong> to{' '}
              <strong>{pendingConversion.toCurrency}</strong>. Optionally enter your project FX factor to scale existing unit rates, or dismiss to keep numeric rates as entered.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-slate-300">1 {pendingConversion.fromCurrency} =</span>
            <input
              type="number"
              step="0.0001"
              min="0.0001"
              value={conversionFactor}
              onChange={(e) => setConversionFactor(e.target.value)}
              className="w-24 bg-slate-800 border border-slate-600 rounded px-2 py-1 font-mono tabular-nums text-white text-right"
            />
            <span className="font-mono text-slate-300">{pendingConversion.toCurrency}</span>
            <button
              type="button"
              onClick={handleApplyConversionFactor}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold rounded-lg cursor-pointer"
            >
              Convert Rates
            </button>
            <button
              type="button"
              onClick={() => setPendingConversion(null)}
              className="px-2.5 py-1.5 text-slate-300 hover:text-white cursor-pointer"
            >
              Keep Numbers
            </button>
          </div>
        </div>
      )}

      {activeTab === 'qto' ? (
        <div className="space-y-6">
          {/* Element-wise QTO */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Element-Wise Quantity Takeoff
              </h3>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {uniqueElements.length} unique elements
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Category</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Count</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Total Length (m)</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Total Area (m²)</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Total Volume (m³)</th>
                    <th className="py-2.5 px-4 font-semibold text-right">BOQ Basis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {categoryTakeoff.map((c) => (
                    <tr key={c.category} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-medium text-slate-900">{c.category}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{c.count}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {c.totalLength.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {c.totalArea.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {c.totalVolume.toFixed(3)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {c.billableQty} {c.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Floor-wise QTO */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Floor-Wise Quantity Summary
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Floor Level</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Elements</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Area (m²)</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Volume (m³)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {floorTakeoff.map((f) => (
                      <tr key={f.storey}>
                        <td className="py-2.5 px-4 font-medium text-slate-900">{f.storey}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{f.count}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {f.area.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {f.volume.toFixed(3)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Material-wise QTO */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Material-Wise Quantity Summary
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">IFC Material</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Elements</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Area (m²)</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Volume (m³)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {materialTakeoff.map((m) => (
                      <tr key={m.material}>
                        <td className="py-2.5 px-4 font-medium text-slate-900">{m.material}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{m.count}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {m.area.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {m.volume.toFixed(3)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {unconfiguredCount > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold">User-Configured Rates Required: </span>
                <span>
                  {unconfiguredCount} categories currently have {formatCurrency(0, currency)} unit rates because market prices are never fabricated. Enter your project Material, Labour, and Equipment rates in {currency} below or import a CSV rate sheet.
                </span>
              </div>
            </div>
          )}

          {/* Cost KPI Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Material Cost ({currency})</div>
              <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
                {formatCurrency(grandTotals.material, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Labour Cost ({currency})</div>
              <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
                {formatCurrency(grandTotals.labour, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Equipment Cost ({currency})</div>
              <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
                {formatCurrency(grandTotals.equipment, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">
                Total {discipline === 'architectural' ? 'Architectural' : 'Structural'} Cost ({currency})
              </div>
              <div className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1">
                {formatCurrency(grandTotals.total, currency)}
              </div>
            </div>
          </div>

          {/* Configurable BOQ Rates Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-slate-500" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Configurable Bill of Quantities (BOQ) — {currency} ({currencySymbol})
                </h3>
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={csvInputRef}
                  type="file"
                  accept=".csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImportCsv(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => csvInputRef.current?.click()}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import CSV Rates</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveRates}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Saving...' : 'Save Rates'}</span>
                </button>
              </div>
            </div>

            {message && (
              <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-800">
                {message}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">BOQ</th>
                    <th className="py-2.5 px-3 font-semibold">Category</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Qty</th>
                    <th className="py-2.5 px-3 font-semibold">Unit</th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      Material Rate ({currencySymbol})
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      Labour Rate ({currencySymbol})
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      Equipment Rate ({currencySymbol})
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      Total Cost ({currencySymbol})
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {boqRows.map((row) => (
                    <tr key={row.category}>
                      <td className="py-2 px-3 font-mono text-slate-500">{row.itemNo}</td>
                      <td className="py-2 px-3 font-medium text-slate-900">
                        <div>{row.category}</div>
                        <div className="text-[11px] text-slate-400">{row.rateSource}</div>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{row.quantity}</td>
                      <td className="py-2 px-3 font-mono text-slate-600">{row.unit}</td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={row.materialRate}
                          onChange={(e) =>
                            updateRateField(row.category, 'materialRate', Number(e.target.value))
                          }
                          className="w-24 text-right font-mono tabular-nums border border-slate-200 rounded px-2 py-1 focus:outline-none focus:border-slate-900"
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={row.labourRate}
                          onChange={(e) =>
                            updateRateField(row.category, 'labourRate', Number(e.target.value))
                          }
                          className="w-24 text-right font-mono tabular-nums border border-slate-200 rounded px-2 py-1 focus:outline-none focus:border-slate-900"
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={row.equipmentRate}
                          onChange={(e) =>
                            updateRateField(row.category, 'equipmentRate', Number(e.target.value))
                          }
                          className="w-24 text-right font-mono tabular-nums border border-slate-200 rounded px-2 py-1 focus:outline-none focus:border-slate-900"
                        />
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatCurrency(row.totalCost, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Floor-Wise Cost Breakdown */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Floor-Wise Cost Distribution ({currency})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Floor Level</th>
                    <th className="py-2.5 px-4 font-semibold text-right">
                      Material ({currencySymbol})
                    </th>
                    <th className="py-2.5 px-4 font-semibold text-right">
                      Labour ({currencySymbol})
                    </th>
                    <th className="py-2.5 px-4 font-semibold text-right">
                      Equipment ({currencySymbol})
                    </th>
                    <th className="py-2.5 px-4 font-semibold text-right">
                      Floor Total ({currencySymbol})
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {floorTakeoff.map((f) => (
                    <tr key={f.storey}>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{f.storey}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {formatCurrency(f.materialCost, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {formatCurrency(f.labourCost, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {formatCurrency(f.equipmentCost, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatCurrency(f.totalCost, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Multi-Currency Cost Estimation Summary (Any ISO 4217 Currency) */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Multi-Currency Cost Estimation View
                </h3>
                <p className="text-xs text-slate-500">
                  Add any world currency and enter your project exchange rate relative to {currency} to view parallel totals.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <select
                  value={newTargetCurrency}
                  onChange={(e) => setNewTargetCurrency(e.target.value)}
                  className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white max-w-[220px]"
                >
                  {allCurrencies
                    .filter((c) => c.code !== currency)
                    .map((c) => (
                      <option key={`cmp-add-${c.code}`} value={c.code}>
                        {c.code} ({c.symbol}) — {c.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddComparisonCurrency}
                  className="px-3 py-1.5 font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Currency</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Currency</th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      Exchange Rate (1 {currency} =)
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-right">Material</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Labour</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Equipment</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Total Estimate</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr className="bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      {currency} ({currencySymbol}) · Primary
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                      1.0000
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatCurrency(grandTotals.material, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatCurrency(grandTotals.labour, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatCurrency(grandTotals.equipment, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatCurrency(grandTotals.total, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-400">Active</td>
                  </tr>

                  {multiCurrencyRows.map((row) => (
                    <tr key={row.code}>
                      <td className="py-2 px-4 font-medium text-slate-900">
                        {row.code} ({row.symbol}) · <span className="text-slate-500 font-normal">{row.name}</span>
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          step="0.0001"
                          min="0"
                          placeholder="Enter FX"
                          value={row.fxRate}
                          onChange={(e) =>
                            setComparisonCurrencies((prev) =>
                              prev.map((item) =>
                                item.code === row.code ? { ...item, fxRate: e.target.value } : item,
                              ),
                            )
                          }
                          className="w-28 text-right font-mono tabular-nums border border-slate-200 rounded px-2 py-1 focus:outline-none focus:border-slate-900"
                        />
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                        {row.material !== null ? formatCurrency(row.material, row.code) : 'Enter rate'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                        {row.labour !== null ? formatCurrency(row.labour, row.code) : 'Enter rate'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                        {row.equipment !== null ? formatCurrency(row.equipment, row.code) : 'Enter rate'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.total !== null ? formatCurrency(row.total, row.code) : 'Enter rate'}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCurrencySwitch(row.code)}
                            className="text-[11px] text-blue-700 hover:underline cursor-pointer"
                          >
                            Switch
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setComparisonCurrencies((prev) =>
                                prev.filter((item) => item.code !== row.code),
                              )
                            }
                            aria-label={`Remove ${row.code}`}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
