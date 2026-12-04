import { db, recordActivity, recordNotification } from './db.ts';
import { ingestIfcRevision } from './ifcIngest.ts';
import { generateArchitecturalSampleIfc, generateStructuralSampleIfc } from './sampleIfc.ts';
import { detectGeometricClashes } from './clashEngine.ts';
import type { BimElement } from '../src/types/bim.ts';

export async function seedInitialModelsIfEmpty(): Promise<void> {
  const countRow = db.prepare(`SELECT COUNT(*) as cnt FROM projects`).get() as { cnt: number };
  if (countRow.cnt > 0) return;

  const now = new Date().toISOString();
  const archProjId = 'proj_arch_civic_01';
  const structProjId = 'proj_struct_civic_01';

  db.prepare(
    `INSERT INTO projects (id, discipline, name, description, location, building_type, floors, width, length, height, units, status, created_at, updated_at)
     VALUES (?, 'architectural', ?, ?, ?, ?, ?, ?, ?, ?, 'meters', 'active', ?, ?)`,
  ).run(
    archProjId,
    'Apex Civic Innovation Pavilion',
    'Three-storey civic cultural and exhibition center featuring glazed east curtain wall, central acoustic spine, and cantilevered atrium staircase.',
    'Portland, OR — Waterfront District',
    'Civic & Cultural Assembly',
    3,
    16,
    24,
    11.2,
    now,
    now,
  );

  db.prepare(
    `INSERT INTO projects (id, discipline, name, description, location, building_type, floors, width, length, height, units, status, created_at, updated_at)
     VALUES (?, 'structural', ?, ?, ?, ?, ?, ?, ?, ?, 'meters', 'active', ?, ?)`,
  ).run(
    structProjId,
    'Apex Civic Innovation Pavilion — Primary Frame',
    'Composite steel and reinforced concrete moment frame on spread pad footings supporting 250mm post-tensioned slabs across 3 levels.',
    'Portland, OR — Waterfront District',
    'Composite Steel & RC Moment Frame',
    4,
    16,
    24,
    11.2,
    now,
    now,
  );

  // Also add a completed reference project per discipline so dashboard KPIs reflect active + completed projects realistically
  db.prepare(
    `INSERT INTO projects (id, discipline, name, description, location, building_type, floors, width, length, height, units, status, created_at, updated_at)
     VALUES (?, 'architectural', ?, ?, ?, ?, ?, ?, ?, ?, 'meters', 'completed', ?, ?)`,
  ).run(
    'proj_arch_archive_02',
    'Northgate Transit Concourse',
    'Completed architectural envelope and interior fit-out package for commuter rail concourse.',
    'Seattle, WA',
    'Transportation Terminal',
    2,
    28,
    64,
    9.5,
    now,
    now,
  );

  db.prepare(
    `INSERT INTO projects (id, discipline, name, description, location, building_type, floors, width, length, height, units, status, created_at, updated_at)
     VALUES (?, 'structural', ?, ?, ?, ?, ?, ?, ?, ?, 'meters', 'completed', ?, ?)`,
  ).run(
    'proj_struct_archive_02',
    'Northgate Transit Concourse — Long-Span Trusses',
    'Completed structural steel roof truss and concrete pier foundation package.',
    'Seattle, WA',
    'Long-Span Steel Frame',
    2,
    28,
    64,
    9.5,
    now,
    now,
  );

  // Ingest real generated IFC4 STEP files via web-ifc
  const archIfcText = generateArchitecturalSampleIfc('v1');
  const archRev = await ingestIfcRevision({
    projectId: archProjId,
    discipline: 'architectural',
    fileName: 'Apex_Civic_Pavilion_Arch_v1.ifc',
    buffer: new TextEncoder().encode(archIfcText),
    uploadedBy: 'Elena Vance, AIA (Lead Architect)',
    notes: 'Initial IFC4 Coordination View architectural envelope, spatial rooms, and circulation.',
  });

  const structIfcText = generateStructuralSampleIfc('v1');
  const structRev = await ingestIfcRevision({
    projectId: structProjId,
    discipline: 'structural',
    fileName: 'Apex_Civic_Pavilion_Struct_v1.ifc',
    buffer: new TextEncoder().encode(structIfcText),
    uploadedBy: 'Marcus Chen, PE (Principal Structural Engineer)',
    notes: 'Initial IFC4 primary concrete columns, spread footings, PT floor slabs, and steel girders.',
  });

  // Publish both initial revisions to Model Coordination workspace
  const archSnapId = `snap_arch_${Date.now()}`;
  const structSnapId = `snap_struct_${Date.now() + 1}`;

  db.prepare(
    `INSERT OR REPLACE INTO coordination_snapshots
     (id, discipline, project_id, project_name, revision_id, version, file_name, schema_version, units, coordinates_origin_json, element_count, published_at)
     VALUES (?, 'architectural', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    archSnapId,
    archProjId,
    'Apex Civic Innovation Pavilion',
    archRev.id,
    archRev.version,
    archRev.fileName,
    archRev.schemaVersion,
    archRev.units,
    JSON.stringify(archRev.coordinatesOrigin),
    archRev.elementCount,
    now,
  );

  db.prepare(
    `INSERT OR REPLACE INTO coordination_snapshots
     (id, discipline, project_id, project_name, revision_id, version, file_name, schema_version, units, coordinates_origin_json, element_count, published_at)
     VALUES (?, 'structural', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    structSnapId,
    structProjId,
    'Apex Civic Innovation Pavilion — Primary Frame',
    structRev.id,
    structRev.version,
    structRev.fileName,
    structRev.schemaVersion,
    structRev.units,
    JSON.stringify(structRev.coordinatesOrigin),
    structRev.elementCount,
    now,
  );

  // Run deterministic 3D geometric clash detection right away (AI solutions can be generated on demand via Gemini)
  const loadEls = (revId: string): BimElement[] =>
    (
      db
        .prepare(`SELECT * FROM bim_elements WHERE revision_id = ?`)
        .all(revId) as Array<Record<string, unknown>>
    ).map((r) => ({
      id: String(r.id),
      revisionId: String(r.revision_id),
      expressID: Number(r.express_id),
      globalId: String(r.global_id),
      ifcType: String(r.ifc_type),
      category: String(r.category),
      name: String(r.name),
      description: String(r.description),
      tag: String(r.tag),
      storey: String(r.storey),
      elevation: Number(r.elevation),
      length: Number(r.length),
      width: Number(r.width),
      height: Number(r.height),
      area: Number(r.area),
      volume: Number(r.volume),
      material: String(r.material),
      properties: JSON.parse(String(r.properties_json)),
      bbox: JSON.parse(String(r.bbox_json)),
      mesh: r.mesh_json ? JSON.parse(String(r.mesh_json)) : null,
    }));

  const archEls = loadEls(archRev.id);
  const structEls = loadEls(structRev.id);
  const clashes = detectGeometricClashes(archEls, structEls);

  const insertClash = db.prepare(
    `INSERT INTO coordination_clashes (
      id, clash_code, arch_snapshot_id, struct_snapshot_id,
      arch_element_id, arch_global_id, arch_element_name, arch_element_type, arch_storey,
      struct_element_id, struct_global_id, struct_element_name, struct_element_type, struct_storey,
      location_json, overlap_dimensions_json, overlap_volume, severity, status,
      ai_recommendation, ai_alternatives_json, engineering_considerations, safety_notice,
      reviewed_by, review_notes, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Unresolved', '', '[]', '', '', '', '', ?)`,
  );

  for (const c of clashes) {
    insertClash.run(
      `clh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      c.clashCode,
      archSnapId,
      structSnapId,
      c.archElement.id,
      c.archElement.globalId,
      c.archElement.name,
      c.archElement.ifcType,
      c.archElement.storey,
      c.structElement.id,
      c.structElement.globalId,
      c.structElement.name,
      c.structElement.ifcType,
      c.structElement.storey,
      JSON.stringify(c.location),
      JSON.stringify(c.overlapDimensions),
      c.overlapVolume,
      c.severity,
      now,
    );
  }

  recordActivity(
    'coordination',
    'Initial Federated Clash Detection Completed',
    `Detected ${clashes.length} spatial intersections between Architectural v1 and Structural v1 models.`,
  );
  recordNotification(
    'structural',
    'warning',
    `${clashes.length} Coordination Clashes Detected`,
    `Model Coordination flagged ${clashes.length} geometric clashes involving structural members. Run AI Clash Analysis or review in Structural Clashes.`,
  );
  recordNotification(
    'coordination',
    'warning',
    `${clashes.length} Hard Clashes Awaiting AI Analysis`,
    `Published Architectural v1 and Structural v1 intersect at ${clashes.length} locations.`,
  );
}
