import path from 'path';
import * as WebIFC from 'web-ifc';
import type {
  BimElement,
  BoundingBox,
  Discipline,
  ElementMeshData,
  RevisionDiff,
} from '../src/types/bim.ts';

export interface ParsedIfcModel {
  schemaVersion: string;
  units: string;
  storeys: Array<{ name: string; elevation: number }>;
  coordinatesOrigin: [number, number, number];
  elements: Omit<BimElement, 'id' | 'revisionId'>[];
}

const ARCH_TYPES = new Set([
  'IFCWALL',
  'IFCWALLSTANDARDCASE',
  'IFCWALLELEMENTEDCASE',
  'IFCDOOR',
  'IFCWINDOW',
  'IFCSPACE',
  'IFCSLAB',
  'IFCROOF',
  'IFCSTAIR',
  'IFCSTAIRFLIGHT',
  'IFCCOVERING',
  'IFCCURTAINWALL',
  'IFCRAILING',
  'IFCRAMP',
  'IFCRAMPFLIGHT',
  'IFCFURNISHINGELEMENT',
  'IFCBUILDINGELEMENTPROXY',
]);

const STRUCT_TYPES = new Set([
  'IFCBEAM',
  'IFCCOLUMN',
  'IFCSLAB',
  'IFCFOOTING',
  'IFCPILE',
  'IFCMEMBER',
  'IFCPLATE',
  'IFCREINFORCINGBAR',
  'IFCWALL',
  'IFCWALLSTANDARDCASE',
  'IFCBUILDINGELEMENTPROXY',
]);

function categorizeIfcType(ifcType: string, discipline: Discipline): string {
  const t = ifcType.toUpperCase();
  if (t.includes('WALL') && !t.includes('CURTAIN')) {
    return discipline === 'structural' ? 'Shear Walls' : 'Walls';
  }
  if (t === 'IFCCURTAINWALL') return 'Curtain Walls';
  if (t === 'IFCDOOR') return 'Doors';
  if (t === 'IFCWINDOW') return 'Windows';
  if (t === 'IFCSPACE') return 'Rooms & Spaces';
  if (t === 'IFCSLAB') return discipline === 'structural' ? 'Structural Slabs' : 'Floors & Slabs';
  if (t === 'IFCROOF') return 'Roofs';
  if (t.includes('STAIR') || t.includes('RAMP')) return 'Staircases';
  if (t === 'IFCCOVERING') return 'Ceilings & Finishes';
  if (t === 'IFCBEAM') return 'Beams';
  if (t === 'IFCCOLUMN') return 'Columns';
  if (t === 'IFCFOOTING' || t === 'IFCPILE') return 'Foundations';
  if (t === 'IFCMEMBER' || t === 'IFCPLATE') return 'Structural Framing';
  if (t === 'IFCREINFORCINGBAR') return 'Reinforcement';
  return 'Other Elements';
}

function defaultColorForType(ifcType: string, discipline: Discipline): [number, number, number, number] {
  const t = ifcType.toUpperCase();
  if (t.includes('WALL')) return discipline === 'structural' ? [0.68, 0.65, 0.61, 1] : [0.88, 0.87, 0.84, 1];
  if (t === 'IFCCURTAINWALL') return [0.55, 0.78, 0.92, 0.65];
  if (t === 'IFCDOOR') return [0.62, 0.42, 0.25, 1];
  if (t === 'IFCWINDOW') return [0.46, 0.76, 0.95, 0.55];
  if (t === 'IFCSPACE') return [0.35, 0.68, 0.82, 0.25];
  if (t === 'IFCSLAB') return discipline === 'structural' ? [0.58, 0.62, 0.66, 1] : [0.76, 0.78, 0.8, 1];
  if (t.includes('STAIR')) return [0.66, 0.6, 0.52, 1];
  if (t === 'IFCCOVERING') return [0.93, 0.93, 0.91, 0.85];
  if (t === 'IFCBEAM') return [0.85, 0.48, 0.16, 1];
  if (t === 'IFCCOLUMN') return [0.78, 0.36, 0.14, 1];
  if (t === 'IFCFOOTING' || t === 'IFCPILE') return [0.45, 0.48, 0.52, 1];
  if (t === 'IFCMEMBER') return [0.22, 0.46, 0.68, 1];
  return [0.7, 0.72, 0.75, 1];
}

function unwrapIfcValue(val: unknown): string | number | boolean | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return val;
  if (typeof val === 'object' && 'value' in (val as Record<string, unknown>)) {
    const inner = (val as { value: unknown }).value;
    if (typeof inner === 'string' || typeof inner === 'number' || typeof inner === 'boolean') {
      return inner;
    }
  }
  return null;
}

function transformPoint(
  x: number,
  y: number,
  z: number,
  m: number[],
): [number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function transformNormal(
  nx: number,
  ny: number,
  nz: number,
  m: number[],
): [number, number, number] {
  const rx = m[0] * nx + m[4] * ny + m[8] * nz;
  const ry = m[1] * nx + m[5] * ny + m[9] * nz;
  const rz = m[2] * nx + m[6] * ny + m[10] * nz;
  const len = Math.hypot(rx, ry, rz) || 1;
  return [rx / len, ry / len, rz / len];
}

function computeMeshMetrics(positions: number[], indices: number[]): { area: number; volume: number } {
  let area = 0;
  let signedVolume = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;

    const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
    const bx = positions[i1], by = positions[i1 + 1], bz = positions[i1 + 2];
    const cx = positions[i2], cy = positions[i2 + 1], cz = positions[i2 + 2];

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const crx = aby * acz - abz * acy;
    const cry = abz * acx - abx * acz;
    const crz = abx * acy - aby * acx;
    area += 0.5 * Math.hypot(crx, cry, crz);

    signedVolume +=
      (ax * (by * cz - bz * cy) -
        ay * (bx * cz - bz * cx) +
        az * (bx * cy - by * cx)) /
      6.0;
  }
  return {
    area: Number(area.toFixed(3)),
    volume: Number(Math.abs(signedVolume).toFixed(4)),
  };
}

export async function parseIfcBuffer(
  buffer: Uint8Array,
  discipline: Discipline,
): Promise<ParsedIfcModel> {
  const ifcApi = new WebIFC.IfcAPI();
  const wasmDir = path.resolve(process.cwd(), 'node_modules/web-ifc/') + path.sep;
  ifcApi.SetWasmPath(wasmDir, true);
  await ifcApi.Init();
  ifcApi.SetLogLevel(WebIFC.LogLevel.LOG_LEVEL_OFF);

  const modelID = ifcApi.OpenModel(buffer, {
    COORDINATE_TO_ORIGIN: false,
    CIRCLE_SEGMENTS: 16,
  });

  if (modelID < 0) {
    ifcApi.Dispose();
    throw new Error('Unable to open IFC model. Ensure the file is a valid IFC2x3 or IFC4 STEP file.');
  }

  try {
    const schemaVersion = ifcApi.GetModelSchema(modelID) || 'IFC4';

    // Detect length units
    let detectedUnits = 'meters';
    try {
      const unitAssignIds = ifcApi.GetLineIDsWithType(modelID, WebIFC.IFCUNITASSIGNMENT);
      if (unitAssignIds.size() > 0) {
        const ua = ifcApi.GetLine(modelID, unitAssignIds.get(0), true);
        const unitsArr = ua?.Units || [];
        for (const u of unitsArr) {
          const uType = unwrapIfcValue(u?.UnitType);
          const prefix = unwrapIfcValue(u?.Prefix);
          const name = unwrapIfcValue(u?.Name);
          if (uType === 'LENGTHUNIT') {
            if (prefix === 'MILLI') detectedUnits = 'millimeters';
            else if (name === 'FOOT') detectedUnits = 'feet';
            else detectedUnits = 'meters';
          }
        }
      }
    } catch {
      detectedUnits = 'meters';
    }

    // Build spatial storey mapping
    const storeysMap = new Map<string, { name: string; elevation: number }>();
    const elementStoreyMap = new Map<number, { name: string; elevation: number }>();

    try {
      const storeyIds = ifcApi.GetLineIDsWithType(modelID, WebIFC.IFCBUILDINGSTOREY);
      for (let i = 0; i < storeyIds.size(); i++) {
        const sId = storeyIds.get(i);
        const sLine = ifcApi.GetLine(modelID, sId);
        const sName = String(unwrapIfcValue(sLine?.Name) || `Level ${i + 1}`);
        let elev = Number(unwrapIfcValue(sLine?.Elevation) ?? 0);
        if (detectedUnits === 'millimeters') elev = elev / 1000;
        storeysMap.set(String(sId), { name: sName, elevation: Number(elev.toFixed(3)) });
      }

      const relContainedIds = ifcApi.GetLineIDsWithType(
        modelID,
        WebIFC.IFCRELCONTAINEDINSPATIALSTRUCTURE,
      );
      for (let i = 0; i < relContainedIds.size(); i++) {
        const rel = ifcApi.GetLine(modelID, relContainedIds.get(i));
        const structRef = rel?.RelatingStructure?.value;
        const storeyInfo = structRef ? storeysMap.get(String(structRef)) : undefined;
        if (storeyInfo && Array.isArray(rel?.RelatedElements)) {
          for (const elRef of rel.RelatedElements) {
            if (elRef?.value) {
              elementStoreyMap.set(elRef.value, storeyInfo);
            }
          }
        }
      }
    } catch {
      // Fallback handled below
    }

    // Stream all meshes with linear scaling to meters (Y-up in Three.js)
    const meshMap = new Map<
      number,
      {
        positions: number[];
        normals: number[];
        indices: number[];
        color: [number, number, number, number];
        bbox: BoundingBox;
      }
    >();

    ifcApi.StreamAllMeshes(
      modelID,
      (flatMesh) => {
        const expressID = flatMesh.expressID;
        const geoms = flatMesh.geometries;
        const positions: number[] = [];
        const normals: number[] = [];
        const indices: number[] = [];
        let color: [number, number, number, number] = [0.75, 0.77, 0.8, 1];
        let minX = Infinity,
          minY = Infinity,
          minZ = Infinity;
        let maxX = -Infinity,
          maxY = -Infinity,
          maxZ = -Infinity;

        for (let g = 0; g < geoms.size(); g++) {
          const pg = geoms.get(g);
          if (g === 0 && pg.hasColor) {
            color = [pg.color.x, pg.color.y, pg.color.z, pg.color.w];
          }
          const ifcGeom = ifcApi.GetGeometry(modelID, pg.geometryExpressID);
          const verts = ifcApi.GetVertexArray(
            ifcGeom.GetVertexData(),
            ifcGeom.GetVertexDataSize(),
          );
          const inds = ifcApi.GetIndexArray(
            ifcGeom.GetIndexData(),
            ifcGeom.GetIndexDataSize(),
          );
          const matrix = pg.flatTransformation;
          const baseVertexOffset = positions.length / 3;

          for (let v = 0; v < verts.length; v += 6) {
            const [wx, wy, wz] = transformPoint(verts[v], verts[v + 1], verts[v + 2], matrix);
            const [nx, ny, nz] = transformNormal(verts[v + 3], verts[v + 4], verts[v + 5], matrix);
            positions.push(
              Number(wx.toFixed(4)),
              Number(wy.toFixed(4)),
              Number(wz.toFixed(4)),
            );
            normals.push(
              Number(nx.toFixed(4)),
              Number(ny.toFixed(4)),
              Number(nz.toFixed(4)),
            );
            if (wx < minX) minX = wx;
            if (wy < minY) minY = wy;
            if (wz < minZ) minZ = wz;
            if (wx > maxX) maxX = wx;
            if (wy > maxY) maxY = wy;
            if (wz > maxZ) maxZ = wz;
          }

          for (let k = 0; k < inds.length; k++) {
            indices.push(baseVertexOffset + inds[k]);
          }
          ifcGeom.delete();
        }

        if (positions.length > 0 && Number.isFinite(minX)) {
          meshMap.set(expressID, {
            positions,
            normals,
            indices,
            color,
            bbox: {
              min: [Number(minX.toFixed(4)), Number(minY.toFixed(4)), Number(minZ.toFixed(4))],
              max: [Number(maxX.toFixed(4)), Number(maxY.toFixed(4)), Number(maxZ.toFixed(4))],
            },
          });
        }
        if (typeof (flatMesh as { delete?: () => void }).delete === 'function') {
          flatMesh.delete();
        }
      },
      true,
    );

    // Collect all IFC elements (both meshed and spaces/items with properties)
    const candidateExpressIds = new Set<number>(meshMap.keys());
    const allowedSet = discipline === 'architectural' ? ARCH_TYPES : STRUCT_TYPES;

    // Also include IfcSpace explicitly for architectural models (rooms might lack solid breps in some IFCs)
    if (discipline === 'architectural') {
      try {
        const spaceIds = ifcApi.GetLineIDsWithType(modelID, WebIFC.IFCSPACE);
        for (let i = 0; i < spaceIds.size(); i++) {
          candidateExpressIds.add(spaceIds.get(i));
        }
      } catch {
        // ignore
      }
    }

    // Fallback: collect all subtypes of IfcBuildingElement if discipline filter has too few
    const allLines = ifcApi.GetAllTypesOfModel(modelID);
    const knownTypeCodes = new Map<string, number>();
    for (const t of allLines) {
      knownTypeCodes.set(t.typeName.toUpperCase(), t.typeID);
      if (allowedSet.has(t.typeName.toUpperCase())) {
        const ids = ifcApi.GetLineIDsWithType(modelID, t.typeID);
        for (let i = 0; i < ids.size(); i++) {
          candidateExpressIds.add(ids.get(i));
        }
      }
    }

    // Build fast deterministic maps for PropertySets, QuantitySets, and Materials
    const elementPropSetIds = new Map<number, number[]>();
    const elementMaterialNames = new Map<number, string[]>();

    try {
      const relPropIds = ifcApi.GetLineIDsWithType(modelID, WebIFC.IFCRELDEFINESBYPROPERTIES);
      for (let i = 0; i < relPropIds.size(); i++) {
        const rel = ifcApi.GetLine(modelID, relPropIds.get(i));
        const psetId = rel?.RelatingPropertyDefinition?.value;
        if (!psetId || !Array.isArray(rel?.RelatedObjects)) continue;
        for (const objRef of rel.RelatedObjects) {
          const eid = objRef?.value;
          if (!eid) continue;
          if (!elementPropSetIds.has(eid)) elementPropSetIds.set(eid, []);
          elementPropSetIds.get(eid)!.push(psetId);
        }
      }
    } catch {
      // ignore
    }

    try {
      const relMatIds = ifcApi.GetLineIDsWithType(modelID, WebIFC.IFCRELASSOCIATESMATERIAL);
      for (let i = 0; i < relMatIds.size(); i++) {
        const rel = ifcApi.GetLine(modelID, relMatIds.get(i));
        const matRefId = rel?.RelatingMaterial?.value;
        if (!matRefId || !Array.isArray(rel?.RelatedObjects)) continue;
        const matLine = ifcApi.GetLine(modelID, matRefId, true);
        const names: string[] = [];
        const directName = unwrapIfcValue(matLine?.Name);
        if (directName) names.push(String(directName));
        if (Array.isArray(matLine?.Materials)) {
          for (const m of matLine.Materials) {
            const n = unwrapIfcValue(m?.Name);
            if (n) names.push(String(n));
          }
        }
        if (Array.isArray(matLine?.MaterialLayers)) {
          for (const l of matLine.MaterialLayers) {
            const n = unwrapIfcValue(l?.Material?.Name);
            if (n) names.push(String(n));
          }
        }
        if (matLine?.ForLayerSet && Array.isArray(matLine.ForLayerSet.MaterialLayers)) {
          for (const l of matLine.ForLayerSet.MaterialLayers) {
            const n = unwrapIfcValue(l?.Material?.Name);
            if (n) names.push(String(n));
          }
        }
        if (names.length > 0) {
          for (const objRef of rel.RelatedObjects) {
            const eid = objRef?.value;
            if (!eid) continue;
            if (!elementMaterialNames.has(eid)) elementMaterialNames.set(eid, []);
            elementMaterialNames.get(eid)!.push(...names);
          }
        }
      }
    } catch {
      // ignore
    }

    const elements: Omit<BimElement, 'id' | 'revisionId'>[] = [];
    let globalMinX = Infinity,
      globalMinY = Infinity,
      globalMinZ = Infinity;

    for (const expressID of candidateExpressIds) {
      const line = ifcApi.GetLine(modelID, expressID);
      if (!line) continue;

      const typeCode = ifcApi.GetLineType(modelID, expressID);
      const ifcType = (ifcApi.GetNameFromTypeCode(typeCode) || 'IFCELEMENT').toUpperCase();

      // Skip opening elements or spatial containers other than IFCSPACE
      if (
        ifcType === 'IFCOPENINGELEMENT' ||
        ifcType === 'IFCPROJECT' ||
        ifcType === 'IFCSITE' ||
        ifcType === 'IFCBUILDING' ||
        ifcType === 'IFCBUILDINGSTOREY'
      ) {
        continue;
      }

      // If this model has discipline-specific elements, filter out irrelevant types unless it's a generic model
      const isExpectedDiscipline = allowedSet.has(ifcType);
      if (!isExpectedDiscipline && candidateExpressIds.size > 5) {
        // Keep if it has mesh geometry and isn't explicitly excluded
        if (!meshMap.has(expressID)) continue;
      }

      const globalId = String(unwrapIfcValue(line.GlobalId) || `GUID-${expressID}`);
      const name = String(unwrapIfcValue(line.Name) || `${ifcType.replace(/^IFC/, '')}-${expressID}`);
      const description = String(unwrapIfcValue(line.Description) || '');
      const tag = String(unwrapIfcValue(line.Tag) || `EL-${expressID}`);

      // Extract Property Sets and Quantity Sets
      const properties: Record<string, Record<string, string | number | boolean>> = {};
      let qArea = 0;
      let qVolume = 0;
      let qLength = 0;
      let qWidth = 0;
      let qHeight = 0;

      try {
        const psetIds = elementPropSetIds.get(expressID) || [];
        for (const psetId of psetIds) {
          const pset = ifcApi.GetLine(modelID, psetId, true);
          if (!pset) continue;
          const psetName = String(unwrapIfcValue(pset?.Name) || 'Properties');
          const propsObj: Record<string, string | number | boolean> = {};

          if (Array.isArray(pset?.HasProperties)) {
            for (const prop of pset.HasProperties) {
              const pName = String(unwrapIfcValue(prop?.Name) || '');
              const pVal = unwrapIfcValue(prop?.NominalValue);
              if (pName && pVal !== null) {
                propsObj[pName] = pVal;
              }
            }
          }

          if (Array.isArray(pset?.Quantities)) {
            for (const q of pset.Quantities) {
              const qName = String(unwrapIfcValue(q?.Name) || '');
              const numVal =
                unwrapIfcValue(q?.AreaValue) ??
                unwrapIfcValue(q?.VolumeValue) ??
                unwrapIfcValue(q?.LengthValue) ??
                unwrapIfcValue(q?.WeightValue) ??
                unwrapIfcValue(q?.CountValue);
              if (qName && numVal !== null) {
                propsObj[qName] = numVal;
                const lower = qName.toLowerCase();
                if (typeof numVal === 'number') {
                  if (lower.includes('netfloorarea') || lower.includes('netsidearea') || lower.includes('area')) {
                    if (qArea === 0 || lower.includes('net')) qArea = numVal;
                  }
                  if (lower.includes('netvolume') || lower.includes('volume')) {
                    if (qVolume === 0 || lower.includes('net')) qVolume = numVal;
                  }
                  if (lower === 'length') qLength = numVal;
                  if (lower === 'width' || lower === 'thickness') qWidth = numVal;
                  if (lower === 'height' || lower === 'depth') qHeight = numVal;
                }
              }
            }
          }

          if (Object.keys(propsObj).length > 0) {
            properties[psetName] = { ...(properties[psetName] || {}), ...propsObj };
          }
        }
      } catch {
        // No psets
      }

      // Extract Material
      const matList = elementMaterialNames.get(expressID) || [];
      const material = matList.length > 0 ? Array.from(new Set(matList)).join(' / ') : 'Unspecified';

      const meshRecord = meshMap.get(expressID);
      const bbox: BoundingBox = meshRecord
        ? meshRecord.bbox
        : { min: [0, 0, 0], max: [0, 0, 0] };

      if (meshRecord) {
        if (bbox.min[0] < globalMinX) globalMinX = bbox.min[0];
        if (bbox.min[1] < globalMinY) globalMinY = bbox.min[1];
        if (bbox.min[2] < globalMinZ) globalMinZ = bbox.min[2];
      }

      const dx = Math.max(0, Number((bbox.max[0] - bbox.min[0]).toFixed(3)));
      const dy = Math.max(0, Number((bbox.max[1] - bbox.min[1]).toFixed(3))); // Y is vertical height in Three.js frame
      const dz = Math.max(0, Number((bbox.max[2] - bbox.min[2]).toFixed(3)));

      // Determine length (longest horizontal span), width (shorter horizontal span), height (vertical span)
      const horizMax = Math.max(dx, dz);
      const horizMin = Math.min(dx, dz);
      const length = qLength > 0 ? Number(qLength.toFixed(3)) : horizMax;
      const width = qWidth > 0 ? Number(qWidth.toFixed(3)) : horizMin;
      const height = qHeight > 0 ? Number(qHeight.toFixed(3)) : dy;

      let area = qArea;
      let volume = qVolume;
      if (meshRecord && (area === 0 || volume === 0)) {
        const computed = computeMeshMetrics(meshRecord.positions, meshRecord.indices);
        if (area === 0) {
          if (ifcType === 'IFCSLAB' || ifcType === 'IFCSPACE' || ifcType === 'IFCCOVERING' || ifcType === 'IFCROOF') {
            area = Number((dx * dz).toFixed(3));
          } else if (ifcType.includes('WALL')) {
            area = Number((horizMax * dy).toFixed(3));
          } else {
            area = computed.area;
          }
        }
        if (volume === 0) {
          volume = computed.volume;
        }
      }

      const storeyInfo = elementStoreyMap.get(expressID) ?? {
        name: `Level ${Math.max(1, Math.floor(Math.max(0, bbox.min[1]) / 3.5) + 1)}`,
        elevation: Number(Math.max(0, bbox.min[1]).toFixed(2)),
      };

      const defaultCol = defaultColorForType(ifcType, discipline);
      const meshData: ElementMeshData | null = meshRecord
        ? {
            positions: meshRecord.positions,
            normals: meshRecord.normals,
            indices: meshRecord.indices,
            color:
              meshRecord.color[0] === 0 && meshRecord.color[1] === 0 && meshRecord.color[2] === 0
                ? defaultCol
                : meshRecord.color,
          }
        : null;

      elements.push({
        expressID,
        globalId,
        ifcType,
        category: categorizeIfcType(ifcType, discipline),
        name,
        description,
        tag,
        storey: storeyInfo.name,
        elevation: storeyInfo.elevation,
        length,
        width,
        height,
        area: Number(area.toFixed(3)),
        volume: Number(volume.toFixed(4)),
        material,
        properties,
        bbox,
        mesh: meshData,
      });
    }

    const storeys =
      storeysMap.size > 0
        ? Array.from(storeysMap.values()).sort((a, b) => a.elevation - b.elevation)
        : Array.from(
            new Map(elements.map((e) => [e.storey, { name: e.storey, elevation: e.elevation }])).values(),
          ).sort((a, b) => a.elevation - b.elevation);

    return {
      schemaVersion,
      units: detectedUnits,
      storeys,
      coordinatesOrigin: Number.isFinite(globalMinX)
        ? [Number(globalMinX.toFixed(2)), Number(globalMinY.toFixed(2)), Number(globalMinZ.toFixed(2))]
        : [0, 0, 0],
      elements,
    };
  } finally {
    ifcApi.CloseModel(modelID);
    ifcApi.Dispose();
  }
}

export function computeRevisionDiff(
  prevElements: Array<{
    globalId: string;
    name: string;
    ifcType: string;
    storey: string;
    length: number;
    width: number;
    height: number;
    material: string;
  }>,
  nextElements: Array<{
    globalId: string;
    name: string;
    ifcType: string;
    storey: string;
    length: number;
    width: number;
    height: number;
    material: string;
  }>,
): RevisionDiff {
  const prevMap = new Map(prevElements.map((e) => [e.globalId, e]));
  const nextMap = new Map(nextElements.map((e) => [e.globalId, e]));

  const added: RevisionDiff['added'] = [];
  const deleted: RevisionDiff['deleted'] = [];
  const modified: RevisionDiff['modified'] = [];
  let unchangedCount = 0;

  for (const [gid, next] of nextMap.entries()) {
    const prev = prevMap.get(gid);
    if (!prev) {
      added.push({
        globalId: gid,
        name: next.name,
        ifcType: next.ifcType,
        storey: next.storey,
      });
      continue;
    }

    const changes: string[] = [];
    if (prev.name !== next.name) changes.push(`Name: ${prev.name} -> ${next.name}`);
    if (prev.storey !== next.storey) changes.push(`Storey: ${prev.storey} -> ${next.storey}`);
    if (prev.material !== next.material) changes.push(`Material: ${prev.material} -> ${next.material}`);
    if (
      Math.abs(prev.length - next.length) > 0.01 ||
      Math.abs(prev.width - next.width) > 0.01 ||
      Math.abs(prev.height - next.height) > 0.01
    ) {
      changes.push(
        `Dimensions: ${prev.length}x${prev.width}x${prev.height}m -> ${next.length}x${next.width}x${next.height}m`,
      );
    }

    if (changes.length > 0) {
      modified.push({
        globalId: gid,
        name: next.name,
        ifcType: next.ifcType,
        storey: next.storey,
        changes,
      });
    } else {
      unchangedCount++;
    }
  }

  for (const [gid, prev] of prevMap.entries()) {
    if (!nextMap.has(gid)) {
      deleted.push({
        globalId: gid,
        name: prev.name,
        ifcType: prev.ifcType,
        storey: prev.storey,
      });
    }
  }

  return { added, deleted, modified, unchangedCount };
}
