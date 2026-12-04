import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calculator, CheckCircle2, Info } from 'lucide-react';
import type { BimElement } from '../types/bim';

interface StructAnalysisPanelProps {
  elements: BimElement[];
  selectedElement: BimElement | null;
  onSelectElement: (el: BimElement) => void;
  onAnalysisUpdated?: (summary: Array<{ label: string; value: string }>) => void;
}

type SupportType = 'simply_supported' | 'fixed_fixed' | 'cantilever';

function extractNumericProp(el: BimElement, keys: string[]): number | null {
  for (const pset of Object.values(el.properties || {})) {
    for (const [k, v] of Object.entries(pset)) {
      if (keys.some((target) => k.toLowerCase().includes(target.toLowerCase()))) {
        const num = Number(v);
        if (Number.isFinite(num) && num > 0) return num;
      }
    }
  }
  return null;
}

export const StructAnalysisPanel: React.FC<StructAnalysisPanelProps> = ({
  elements,
  selectedElement,
  onSelectElement,
  onAnalysisUpdated,
}) => {
  const analyzableMembers = useMemo(
    () => elements.filter((e) => e.ifcType === 'IFCBEAM' || e.ifcType === 'IFCCOLUMN'),
    [elements],
  );

  const [memberId, setMemberId] = useState<string>('');
  const [supportType, setSupportType] = useState<SupportType>('simply_supported');
  const [deadLoadKnM, setDeadLoadKnM] = useState<string>('12.5');
  const [liveLoadKnM, setLiveLoadKnM] = useState<string>('8.0');
  const [pointLoadKn, setPointLoadKn] = useState<string>('0');
  const [axialDeadKn, setAxialDeadKn] = useState<string>('680');
  const [axialLiveKn, setAxialLiveKn] = useState<string>('420');
  const [effectiveLengthK, setEffectiveLengthK] = useState<string>('1.0');

  // Optional user overrides ONLY when IFC properties do not specify E or yield/compressive strength
  const [overrideE_GPa, setOverrideE_GPa] = useState<string>('');
  const [overrideStrength_MPa, setOverrideStrength_MPa] = useState<string>('');

  useEffect(() => {
    if (
      selectedElement &&
      (selectedElement.ifcType === 'IFCBEAM' || selectedElement.ifcType === 'IFCCOLUMN')
    ) {
      setMemberId(selectedElement.id);
    } else if (!memberId && analyzableMembers.length > 0) {
      setMemberId(analyzableMembers[0].id);
    }
  }, [selectedElement, analyzableMembers, memberId]);

  const activeMember = useMemo(
    () => analyzableMembers.find((m) => m.id === memberId) || analyzableMembers[0] || null,
    [analyzableMembers, memberId],
  );

  // Extract actual IFC material mechanics only if present in IFC property sets
  const ifcE_MPa = activeMember
    ? extractNumericProp(activeMember, ['YoungModulus', 'ElasticModulus', 'Modulus'])
    : null;
  const ifcYield_MPa = activeMember
    ? extractNumericProp(activeMember, ['YieldStress', 'YieldStrength', 'CompressiveStrength'])
    : null;

  const isBeam = activeMember?.ifcType === 'IFCBEAM';
  const isSteel = activeMember ? /steel|s355|a992/i.test(activeMember.material) : false;

  const calculation = useMemo(() => {
    if (!activeMember) return null;

    const warnings: string[] = [];
    const eGpa = ifcE_MPa ? ifcE_MPa / 1000 : Number(overrideE_GPa);
    const strengthMpa = ifcYield_MPa ? ifcYield_MPa : Number(overrideStrength_MPa);

    if (!ifcE_MPa && (!Number.isFinite(eGpa) || eGpa <= 0)) {
      warnings.push(
        `IFC file does not define Young's Modulus (E) for ${activeMember.tag}. Enter project-verified E (GPa) below to run deflection/buckling checks.`,
      );
    }
    if (!ifcYield_MPa && (!Number.isFinite(strengthMpa) || strengthMpa <= 0)) {
      warnings.push(
        `IFC file does not define design strength (${isSteel ? 'fy' : "f'c"}) for ${activeMember.tag}. Enter verified material strength (MPa) below to compute capacity utilization.`,
      );
    }

    if (isBeam) {
      // Beam span is the longest horizontal dimension in meters
      const L = Math.max(activeMember.length, activeMember.width, 0.1);
      const b = Math.min(activeMember.length, activeMember.width);
      const h = Math.max(activeMember.height, 0.05);

      const dl = Math.max(0, Number(deadLoadKnM) || 0);
      const ll = Math.max(0, Number(liveLoadKnM) || 0);
      const P = Math.max(0, Number(pointLoadKn) || 0);

      // ASCE 7 / Eurocode style LRFD load combination 1.2 DL + 1.6 LL and Service DL + LL
      const w_u = 1.2 * dl + 1.6 * ll; // kN/m
      const w_s = dl + ll; // kN/m
      const P_u = 1.6 * P;

      // Cross-section properties (Solid rectangular fallback vs Wide-Flange approx note)
      // Explicitly state solid rectangular vs rolled flange assumption!
      const area_m2 = isSteel ? (2 * b * (h * 0.08) + (h * 0.84) * (b * 0.05)) : b * h;
      const Ix_m4 = isSteel
        ? (b * Math.pow(h, 3)) / 12 - ((b - b * 0.05) * Math.pow(h * 0.84, 3)) / 12
        : (b * Math.pow(h, 3)) / 12;
      const Zx_m3 = Ix_m4 / (h / 2);

      let R_A = 0;
      let R_B = 0;
      let V_max = 0;
      let M_max = 0;
      let delta_mm = 0;
      const E_kPa = Number.isFinite(eGpa) && eGpa > 0 ? eGpa * 1e6 : 0;

      if (supportType === 'simply_supported') {
        R_A = (w_u * L) / 2 + P_u / 2;
        R_B = R_A;
        V_max = R_A;
        M_max = (w_u * L * L) / 8 + (P_u * L) / 4;
        if (E_kPa > 0) {
          const d_udl = (5 * w_s * Math.pow(L, 4)) / (384 * E_kPa * Ix_m4);
          const d_pt = (P * Math.pow(L, 3)) / (48 * E_kPa * Ix_m4);
          delta_mm = (d_udl + d_pt) * 1000;
        }
      } else if (supportType === 'fixed_fixed') {
        R_A = (w_u * L) / 2 + P_u / 2;
        R_B = R_A;
        V_max = R_A;
        M_max = (w_u * L * L) / 12 + (P_u * L) / 8;
        if (E_kPa > 0) {
          const d_udl = (w_s * Math.pow(L, 4)) / (384 * E_kPa * Ix_m4);
          const d_pt = (P * Math.pow(L, 3)) / (192 * E_kPa * Ix_m4);
          delta_mm = (d_udl + d_pt) * 1000;
        }
      } else {
        // Cantilever (fixed at A, free at B)
        R_A = w_u * L + P_u;
        R_B = 0;
        V_max = R_A;
        M_max = (w_u * L * L) / 2 + P_u * L;
        if (E_kPa > 0) {
          const d_udl = (w_s * Math.pow(L, 4)) / (8 * E_kPa * Ix_m4);
          const d_pt = (P * Math.pow(L, 3)) / (3 * E_kPa * Ix_m4);
          delta_mm = (d_udl + d_pt) * 1000;
        }
      }

      const bendingStress_MPa = (M_max * 1000) / (Zx_m3 * 1e6); // (kNm * 1000 Nm/kNm) / (m3 * 1e6) -> MPa
      const limit360_mm = (L * 1000) / 360;
      const deflectionRatio = delta_mm > 0 ? (L * 1000) / delta_mm : 0;
      const stressRatio =
        Number.isFinite(strengthMpa) && strengthMpa > 0 ? bendingStress_MPa / (0.9 * strengthMpa) : null;

      if (delta_mm > limit360_mm) {
        warnings.push(
          `Serviceability Warning: Calculated deflection (${delta_mm.toFixed(2)} mm) exceeds L/360 limit (${limit360_mm.toFixed(2)} mm).`,
        );
      }
      if (stressRatio !== null && stressRatio > 1.0) {
        warnings.push(
          `Strength Warning: Factored bending stress (${bendingStress_MPa.toFixed(1)} MPa) exceeds 0.9·fy (${(0.9 * strengthMpa).toFixed(1)} MPa).`,
        );
      }

      return {
        kind: 'beam' as const,
        L,
        b,
        h,
        area_cm2: area_m2 * 1e4,
        Ix_cm4: Ix_m4 * 1e8,
        Zx_cm3: Zx_m3 * 1e6,
        w_u,
        w_s,
        P_u,
        R_A,
        R_B,
        V_max,
        M_max,
        bendingStress_MPa,
        delta_mm,
        limit360_mm,
        deflectionRatio,
        stressRatio,
        eGpa: Number.isFinite(eGpa) && eGpa > 0 ? eGpa : null,
        strengthMpa: Number.isFinite(strengthMpa) && strengthMpa > 0 ? strengthMpa : null,
        warnings,
      };
    } else {
      // Column Axial Load & Buckling Check
      const H = Math.max(activeMember.height, 0.1);
      const b = Math.max(activeMember.length, 0.05);
      const d = Math.max(activeMember.width, 0.05);
      const K = Math.max(0.5, Number(effectiveLengthK) || 1.0);

      const dl = Math.max(0, Number(axialDeadKn) || 0);
      const ll = Math.max(0, Number(axialLiveKn) || 0);
      const P_u = 1.2 * dl + 1.6 * ll;

      const Ag_m2 = b * d;
      const I_min_m4 = (Math.max(b, d) * Math.pow(Math.min(b, d), 3)) / 12;
      const r_min_m = Math.sqrt(I_min_m4 / Ag_m2);
      const slenderness = (K * H) / r_min_m;

      const E_kPa = Number.isFinite(eGpa) && eGpa > 0 ? eGpa * 1e6 : 0;
      const P_cr_kN = E_kPa > 0 ? (Math.PI * Math.PI * E_kPa * I_min_m4) / Math.pow(K * H, 2) : null;

      // Preliminary Squash Axial Capacity (0.65 * 0.80 * 0.85 * f'c * Ag for tied concrete or 0.9 * fy * Ag for steel)
      const phiPn_kN =
        Number.isFinite(strengthMpa) && strengthMpa > 0
          ? isSteel
            ? 0.9 * strengthMpa * Ag_m2 * 1000
            : 0.65 * 0.8 * 0.85 * strengthMpa * Ag_m2 * 1000
          : null;

      const axialUtil = phiPn_kN ? P_u / phiPn_kN : null;

      if (slenderness > 200) {
        warnings.push(`Slenderness Warning: KL/r (${slenderness.toFixed(1)}) exceeds 200.`);
      }
      if (axialUtil !== null && axialUtil > 1.0) {
        warnings.push(
          `Capacity Warning: Factored axial load Pu (${P_u.toFixed(1)} kN) exceeds preliminary ΦPn (${phiPn_kN?.toFixed(1)} kN).`,
        );
      }
      if (P_cr_kN !== null && P_u > 0.75 * P_cr_kN) {
        warnings.push(
          `Buckling Warning: Factored load approaches Euler critical buckling load Pcr (${P_cr_kN.toFixed(1)} kN).`,
        );
      }

      return {
        kind: 'column' as const,
        H,
        b,
        d,
        K,
        Ag_cm2: Ag_m2 * 1e4,
        I_min_cm4: I_min_m4 * 1e8,
        r_min_mm: r_min_m * 1000,
        slenderness,
        P_u,
        P_cr_kN,
        phiPn_kN,
        axialUtil,
        eGpa: Number.isFinite(eGpa) && eGpa > 0 ? eGpa : null,
        strengthMpa: Number.isFinite(strengthMpa) && strengthMpa > 0 ? strengthMpa : null,
        warnings,
      };
    }
  }, [
    activeMember,
    isBeam,
    isSteel,
    ifcE_MPa,
    ifcYield_MPa,
    overrideE_GPa,
    overrideStrength_MPa,
    deadLoadKnM,
    liveLoadKnM,
    pointLoadKn,
    axialDeadKn,
    axialLiveKn,
    supportType,
    effectiveLengthK,
  ]);

  useEffect(() => {
    if (!onAnalysisUpdated || !activeMember || !calculation) return;
    if (calculation.kind === 'beam') {
      onAnalysisUpdated([
        { label: 'Analyzed Member', value: `${activeMember.name} (${activeMember.tag})` },
        { label: 'IFC Type & Material', value: `${activeMember.ifcType} · ${activeMember.material}` },
        { label: 'Span / Width / Depth', value: `${calculation.L.toFixed(3)} m × ${calculation.b.toFixed(3)} m × ${calculation.h.toFixed(3)} m` },
        { label: 'Support Condition', value: supportType.replace('_', ' ') },
        { label: 'Factored UDL (1.2DL + 1.6LL)', value: `${calculation.w_u.toFixed(2)} kN/m` },
        { label: 'Support Reactions (RA / RB)', value: `${calculation.R_A.toFixed(2)} kN / ${calculation.R_B.toFixed(2)} kN` },
        { label: 'Max Shear Force (Vmax)', value: `${calculation.V_max.toFixed(2)} kN` },
        { label: 'Max Bending Moment (Mmax)', value: `${calculation.M_max.toFixed(2)} kN·m` },
        { label: 'Bending Stress', value: `${calculation.bendingStress_MPa.toFixed(2)} MPa` },
        { label: 'Max Service Deflection', value: calculation.eGpa ? `${calculation.delta_mm.toFixed(2)} mm (Limit L/360 = ${calculation.limit360_mm.toFixed(2)} mm)` : 'Requires E (GPa)' },
      ]);
    } else {
      onAnalysisUpdated([
        { label: 'Analyzed Member', value: `${activeMember.name} (${activeMember.tag})` },
        { label: 'IFC Type & Material', value: `${activeMember.ifcType} · ${activeMember.material}` },
        { label: 'Section / Unbraced Height', value: `${calculation.b.toFixed(3)} m × ${calculation.d.toFixed(3)} m · H = ${calculation.H.toFixed(3)} m` },
        { label: 'Factored Axial Load (Pu)', value: `${calculation.P_u.toFixed(2)} kN` },
        { label: 'Slenderness Ratio (KL/r)', value: `${calculation.slenderness.toFixed(1)}` },
        { label: 'Euler Buckling Load (Pcr)', value: calculation.P_cr_kN ? `${calculation.P_cr_kN.toFixed(1)} kN` : 'Requires E (GPa)' },
        { label: 'Preliminary Axial Capacity (ΦPn)', value: calculation.phiPn_kN ? `${calculation.phiPn_kN.toFixed(1)} kN` : 'Requires Strength (MPa)' },
      ]);
    }
  }, [activeMember, calculation, supportType, onAnalysisUpdated]);

  if (!activeMember) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
        Upload or select a structural IFC revision containing IfcBeam or IfcColumn elements to run preliminary structural analysis.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            Structural Analysis & Member Verification
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Transparent engineering checks using extracted IFC member geometry paired with explicit load, support, and material inputs.
          </p>
        </div>
        <div className="min-w-[260px]">
          <label className="block text-[11px] text-slate-500 mb-1">Target Structural Member</label>
          <select
            value={activeMember.id}
            onChange={(e) => {
              const found = analyzableMembers.find((m) => m.id === e.target.value);
              if (found) {
                setMemberId(found.id);
                onSelectElement(found);
              }
            }}
            className="w-full text-xs border border-slate-200 bg-white rounded-lg px-3 py-2 focus:outline-none focus:border-amber-600"
          >
            {analyzableMembers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.tag} — {m.name} ({m.storey})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Preliminary Engineering Boundary Notice */}
      <div className="bg-slate-900 text-slate-100 rounded-xl p-4 flex items-start gap-3 text-xs">
        <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold">
            Preliminary Engineering Calculation Sheet — Not a Substitute for Licensed Seal
          </span>
          <p className="text-slate-300 mt-0.5 leading-relaxed">
            Calculations below compute primary reactions, shear, flexure, deflection, and uniaxial column checks from IFC geometry and user-defined loads. Full finite-element lateral, torsional, connection, seismic, and P-Delta verification requires review and approval by a qualified structural engineer.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Column 1: Inputs (Geometry, Loads, Supports, Material) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-display font-semibold text-slate-900">
            <Calculator className="w-4 h-4 text-amber-600" />
            <span>1. Inputs & Boundary Conditions</span>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1.5">
            <div className="font-semibold text-slate-800">Extracted IFC Geometry</div>
            <div className="flex justify-between">
              <span className="text-slate-500">Tag / IFC Type</span>
              <span className="font-mono text-slate-900">
                {activeMember.tag} · {activeMember.ifcType}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Material</span>
              <span className="text-slate-900">{activeMember.material}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Dimensions (L × W × H)</span>
              <span className="font-mono tabular-nums text-slate-900">
                {activeMember.length.toFixed(3)} × {activeMember.width.toFixed(3)} ×{' '}
                {activeMember.height.toFixed(3)} m
              </span>
            </div>
          </div>

          {isBeam ? (
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Support Condition</label>
                <select
                  value={supportType}
                  onChange={(e) => setSupportType(e.target.value as SupportType)}
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-2"
                >
                  <option value="simply_supported">Simply Supported (Pinned–Roller)</option>
                  <option value="fixed_fixed">Fixed–Fixed End Restraint</option>
                  <option value="cantilever">Cantilever (Fixed Free-End)</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Dead Load (kN/m)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={deadLoadKnM}
                    onChange={(e) => setDeadLoadKnM(e.target.value)}
                    className="w-full font-mono tabular-nums border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Live Load (kN/m)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={liveLoadKnM}
                    onChange={(e) => setLiveLoadKnM(e.target.value)}
                    className="w-full font-mono tabular-nums border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Midspan / Tip Point Load (kN)
                </label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={pointLoadKn}
                  onChange={(e) => setPointLoadKn(e.target.value)}
                  className="w-full font-mono tabular-nums border border-slate-200 rounded-lg px-2.5 py-1.5"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Axial Dead (kN)</label>
                  <input
                    type="number"
                    step="10"
                    min="0"
                    value={axialDeadKn}
                    onChange={(e) => setAxialDeadKn(e.target.value)}
                    className="w-full font-mono tabular-nums border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Axial Live (kN)</label>
                  <input
                    type="number"
                    step="10"
                    min="0"
                    value={axialLiveKn}
                    onChange={(e) => setAxialLiveKn(e.target.value)}
                    className="w-full font-mono tabular-nums border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Effective Length Factor (K)
                </label>
                <select
                  value={effectiveLengthK}
                  onChange={(e) => setEffectiveLengthK(e.target.value)}
                  className="w-full font-mono border border-slate-200 rounded-lg px-2.5 py-2"
                >
                  <option value="0.65">0.65 (Fixed–Fixed Braced)</option>
                  <option value="0.80">0.80 (Fixed–Pinned Braced)</option>
                  <option value="1.0">1.00 (Pinned–Pinned Standard)</option>
                  <option value="1.2">1.20 (Fixed–Free Sway)</option>
                  <option value="2.0">2.00 (Cantilever Flagpole)</option>
                </select>
              </div>
            </div>
          )}

          {/* Material Properties (from IFC or explicit engineer entry—never guessed silently) */}
          <div className="pt-3 border-t border-slate-200 space-y-2.5 text-xs">
            <div className="font-semibold text-slate-800">2. Material Properties</div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-slate-600 mb-1">
                  Modulus E (GPa) {ifcE_MPa ? '· IFC' : '· Enter'}
                </label>
                <input
                  type="number"
                  step="1"
                  disabled={Boolean(ifcE_MPa)}
                  value={ifcE_MPa ? (ifcE_MPa / 1000).toFixed(1) : overrideE_GPa}
                  onChange={(e) => setOverrideE_GPa(e.target.value)}
                  placeholder="Not in IFC"
                  className="w-full font-mono tabular-nums border border-slate-200 rounded-lg px-2.5 py-1.5 disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">
                  {isSteel ? 'fy (MPa)' : "f'c (MPa)"} {ifcYield_MPa ? '· IFC' : '· Enter'}
                </label>
                <input
                  type="number"
                  step="5"
                  disabled={Boolean(ifcYield_MPa)}
                  value={ifcYield_MPa ? String(ifcYield_MPa) : overrideStrength_MPa}
                  onChange={(e) => setOverrideStrength_MPa(e.target.value)}
                  placeholder="Not in IFC"
                  className="w-full font-mono tabular-nums border border-slate-200 rounded-lg px-2.5 py-1.5 disabled:bg-slate-100"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Column 2 & 3: Method, Assumptions, Intermediate Steps & Results */}
        {calculation && (
          <div className="lg:col-span-2 space-y-5">
            {calculation.warnings.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-1.5 text-xs text-amber-900">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-700" />
                  <span>Validation Warnings & Missing Data Alerts</span>
                </div>
                <ul className="list-disc pl-5 space-y-1">
                  {calculation.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Results KPI Cards */}
            {calculation.kind === 'beam' ? (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Reactions (RA / RB)</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-1">
                    {calculation.R_A.toFixed(1)} / {calculation.R_B.toFixed(1)} kN
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Max Shear (Vmax)</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-1">
                    {calculation.V_max.toFixed(2)} kN
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Max Moment (Mmax)</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-amber-700 mt-1">
                    {calculation.M_max.toFixed(2)} kN·m
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Max Deflection</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-1">
                    {calculation.eGpa ? `${calculation.delta_mm.toFixed(2)} mm` : 'Needs E'}
                  </div>
                  {calculation.eGpa && (
                    <div className="text-[11px] text-slate-500 font-mono">
                      L/{Math.round(calculation.deflectionRatio)} vs L/360
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Factored Axial (Pu)</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-1">
                    {calculation.P_u.toFixed(1)} kN
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Slenderness (KL/r)</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-1">
                    {calculation.slenderness.toFixed(1)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Euler Buckling (Pcr)</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-amber-700 mt-1">
                    {calculation.P_cr_kN ? `${calculation.P_cr_kN.toFixed(0)} kN` : 'Needs E'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Preliminary ΦPn</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-1">
                    {calculation.phiPn_kN ? `${calculation.phiPn_kN.toFixed(0)} kN` : 'Needs f'}
                  </div>
                </div>
              </div>
            )}

            {/* Intermediate Steps & Engineering Transparency */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                3. Calculation Methods, Assumptions & Intermediate Steps
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-50 rounded-lg p-3.5 space-y-1.5">
                  <div className="font-semibold text-slate-800">Explicit Assumptions</div>
                  <ul className="text-slate-600 space-y-1 list-disc pl-4">
                    <li>Load Combinations: ULS = 1.2 DL + 1.6 LL; SLS = 1.0 DL + 1.0 LL.</li>
                    <li>
                      {calculation.kind === 'beam'
                        ? isSteel
                          ? 'Steel I-section inertia approximated from bounding depth/flange envelope; verify exact AISC/EN rolled profile.'
                          : 'Concrete rectangular section assumed uncracked gross section Ig for preliminary stiffness.'
                        : 'Concentric uniaxial compression; biaxial moments and P-Delta amplification excluded from preliminary check.'}
                    </li>
                    <li>Self-weight should be included explicitly inside Dead Load (DL).</li>
                  </ul>
                </div>

                <div className="bg-slate-50 rounded-lg p-3.5 space-y-1.5">
                  <div className="font-semibold text-slate-800">Intermediate Section Steps</div>
                  {calculation.kind === 'beam' ? (
                    <dl className="space-y-1 font-mono tabular-nums text-slate-700">
                      <div className="flex justify-between">
                        <dt>Span L / Depth h:</dt>
                        <dd>
                          {calculation.L.toFixed(3)} m / {calculation.h.toFixed(3)} m
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Moment of Inertia Ix:</dt>
                        <dd>{calculation.Ix_cm4.toFixed(0)} cm⁴</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Section Modulus Zx:</dt>
                        <dd>{calculation.Zx_cm3.toFixed(0)} cm³</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Factored Line Load wu:</dt>
                        <dd>{calculation.w_u.toFixed(2)} kN/m</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Flexural Stress σb = M/Z:</dt>
                        <dd>{calculation.bendingStress_MPa.toFixed(2)} MPa</dd>
                      </div>
                    </dl>
                  ) : (
                    <dl className="space-y-1 font-mono tabular-nums text-slate-700">
                      <div className="flex justify-between">
                        <dt>Gross Area Ag:</dt>
                        <dd>{calculation.Ag_cm2.toFixed(1)} cm²</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Weak-Axis Imin:</dt>
                        <dd>{calculation.I_min_cm4.toFixed(0)} cm⁴</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Radius of Gyration r:</dt>
                        <dd>{calculation.r_min_mm.toFixed(1)} mm</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Effective Length KL:</dt>
                        <dd>{(calculation.K * calculation.H).toFixed(2)} m</dd>
                      </div>
                    </dl>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-slate-600">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  Live summary synced to Reports &rarr; Structural Analysis Report.
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
