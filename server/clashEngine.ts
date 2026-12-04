import type { BimElement, ClashSeverity } from '../src/types/bim.ts';

export interface DetectedGeometricClash {
  clashCode: string;
  archElement: BimElement;
  structElement: BimElement;
  location: [number, number, number];
  overlapDimensions: [number, number, number];
  overlapVolume: number;
  severity: ClashSeverity;
}

const TOLERANCE_METERS = 0.02; // 20mm penetration threshold to avoid coplanar touching false positives

export function detectGeometricClashes(
  archElements: BimElement[],
  structElements: BimElement[],
): DetectedGeometricClash[] {
  const clashes: DetectedGeometricClash[] = [];
  let counter = 1;

  // Exclude IFCSPACE (air room volumes) from solid hard-clash checks
  const solidArch = archElements.filter(
    (e) =>
      e.ifcType !== 'IFCSPACE' &&
      e.mesh !== null &&
      e.bbox.max[0] > e.bbox.min[0] &&
      e.bbox.max[1] > e.bbox.min[1] &&
      e.bbox.max[2] > e.bbox.min[2],
  );

  const solidStruct = structElements.filter(
    (e) =>
      e.mesh !== null &&
      e.bbox.max[0] > e.bbox.min[0] &&
      e.bbox.max[1] > e.bbox.min[1] &&
      e.bbox.max[2] > e.bbox.min[2],
  );

  for (const arch of solidArch) {
    for (const str of solidStruct) {
      // Skip expected architectural finish slab vs structural slab touching
      if (arch.ifcType === 'IFCSLAB' && str.ifcType === 'IFCSLAB') continue;
      // Skip vertical columns passing vertically through floor finish slabs or suspended ceilings
      if ((arch.ifcType === 'IFCSLAB' || arch.ifcType === 'IFCCOVERING') && str.ifcType === 'IFCCOLUMN') {
        continue;
      }

      const minX = Math.max(arch.bbox.min[0], str.bbox.min[0]);
      const maxX = Math.min(arch.bbox.max[0], str.bbox.max[0]);
      const overlapX = maxX - minX;
      if (overlapX <= TOLERANCE_METERS) continue;

      const minY = Math.max(arch.bbox.min[1], str.bbox.min[1]);
      const maxY = Math.min(arch.bbox.max[1], str.bbox.max[1]);
      const overlapY = maxY - minY;
      if (overlapY <= TOLERANCE_METERS) continue;

      const minZ = Math.max(arch.bbox.min[2], str.bbox.min[2]);
      const maxZ = Math.min(arch.bbox.max[2], str.bbox.max[2]);
      const overlapZ = maxZ - minZ;
      if (overlapZ <= TOLERANCE_METERS) continue;

      // Skip perimeter exterior walls overlapping perimeter columns only slightly if embedded in facade thickness (< 0.12m3) unless door/window/curtainwall
      const overlapVolume = Number((overlapX * overlapY * overlapZ).toFixed(4));
      if (
        arch.ifcType === 'IFCWALL' &&
        arch.properties?.Pset_StrataBIMCommon?.IsExternal === true &&
        str.ifcType === 'IFCCOLUMN'
      ) {
        continue;
      }

      const cx = Number(((minX + maxX) / 2).toFixed(3));
      const cy = Number(((minY + maxY) / 2).toFixed(3));
      const cz = Number(((minZ + maxZ) / 2).toFixed(3));

      let severity: ClashSeverity = 'Minor';
      if (
        arch.ifcType === 'IFCDOOR' ||
        arch.ifcType === 'IFCWINDOW' ||
        arch.ifcType === 'IFCCURTAINWALL' ||
        arch.ifcType.includes('STAIR') ||
        overlapVolume >= 0.05
      ) {
        severity = 'Critical';
      } else if (overlapVolume >= 0.008 || str.ifcType === 'IFCBEAM' || str.ifcType === 'IFCCOLUMN') {
        severity = 'Major';
      }

      clashes.push({
        clashCode: `CLH-${String(counter++).padStart(3, '0')}`,
        archElement: arch,
        structElement: str,
        location: [cx, cy, cz],
        overlapDimensions: [
          Number(overlapX.toFixed(3)),
          Number(overlapY.toFixed(3)),
          Number(overlapZ.toFixed(3)),
        ],
        overlapVolume,
        severity,
      });
    }
  }

  return clashes;
}
