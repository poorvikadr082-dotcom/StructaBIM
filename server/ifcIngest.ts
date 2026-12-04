import fs from 'fs';
import path from 'path';
import { db, recordActivity, recordNotification, UPLOADS_ROOT } from './db.ts';
import { computeRevisionDiff, parseIfcBuffer } from './ifcParser.ts';
import type { Discipline, ModelRevision } from '../src/types/bim.ts';

export async function ingestIfcRevision(params: {
  projectId: string;
  discipline: Discipline;
  fileName: string;
  buffer: Uint8Array;
  uploadedBy: string;
  notes: string;
}): Promise<ModelRevision> {
  const { projectId, discipline, fileName, buffer, uploadedBy, notes } = params;

  const project = db
    .prepare(`SELECT id, name, discipline FROM projects WHERE id = ? AND discipline = ?`)
    .get(projectId, discipline) as { id: string; name: string; discipline: Discipline } | undefined;

  if (!project) {
    throw new Error(`Project ${projectId} not found in ${discipline} workspace.`);
  }

  const parsed = await parseIfcBuffer(buffer, discipline);
  if (parsed.elements.length === 0) {
    throw new Error(
      `No ${discipline} BIM elements could be extracted from "${fileName}". Verify the file contains valid IFC2x3 or IFC4 geometry.`,
    );
  }

  const prevRevRow = db
    .prepare(
      `SELECT id, version FROM model_revisions WHERE project_id = ? AND discipline = ? ORDER BY version DESC LIMIT 1`,
    )
    .get(projectId, discipline) as { id: string; version: number } | undefined;

  const nextVersion = prevRevRow ? prevRevRow.version + 1 : 1;
  const revId = `rev_${discipline.slice(0, 3)}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const disciplineDir = path.join(UPLOADS_ROOT, discipline);
  if (!fs.existsSync(disciplineDir)) {
    fs.mkdirSync(disciplineDir, { recursive: true });
  }
  const safeBase = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const storedFilePath = path.resolve(disciplineDir, `${revId}_v${nextVersion}_${safeBase}`);
  if (!storedFilePath.startsWith(disciplineDir + path.sep)) {
    throw new Error('Invalid file storage path.');
  }
  fs.writeFileSync(storedFilePath, buffer);

  let diff = null;
  if (prevRevRow) {
    const prevElements = db
      .prepare(
        `SELECT global_id as globalId, name, ifc_type as ifcType, storey, length, width, height, material FROM bim_elements WHERE revision_id = ?`,
      )
      .all(prevRevRow.id) as Array<{
      globalId: string;
      name: string;
      ifcType: string;
      storey: string;
      length: number;
      width: number;
      height: number;
      material: string;
    }>;
    diff = computeRevisionDiff(prevElements, parsed.elements);
  }

  const now = new Date().toISOString();

  const insertRev = db.transaction(() => {
    db.prepare(
      `INSERT INTO model_revisions (
        id, project_id, discipline, version, file_name, file_path, file_size,
        schema_version, units, uploaded_by, notes, status, element_count, storey_count,
        storeys_json, coordinates_origin_json, diff_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processed', ?, ?, ?, ?, ?, ?)`,
    ).run(
      revId,
      projectId,
      discipline,
      nextVersion,
      fileName,
      storedFilePath,
      buffer.byteLength,
      parsed.schemaVersion,
      parsed.units,
      uploadedBy,
      notes,
      parsed.elements.length,
      parsed.storeys.length,
      JSON.stringify(parsed.storeys),
      JSON.stringify(parsed.coordinatesOrigin),
      diff ? JSON.stringify(diff) : null,
      now,
    );

    const insertEl = db.prepare(
      `INSERT INTO bim_elements (
        id, revision_id, express_id, global_id, ifc_type, category, name, description,
        tag, storey, elevation, length, width, height, area, volume, material,
        properties_json, bbox_json, mesh_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const categories = new Map<string, string>();

    for (const el of parsed.elements) {
      const elId = `el_${revId}_${el.expressID}`;
      insertEl.run(
        elId,
        revId,
        el.expressID,
        el.globalId,
        el.ifcType,
        el.category,
        el.name,
        el.description,
        el.tag,
        el.storey,
        el.elevation,
        el.length,
        el.width,
        el.height,
        el.area,
        el.volume,
        el.material,
        JSON.stringify(el.properties),
        JSON.stringify(el.bbox),
        el.mesh ? JSON.stringify(el.mesh) : null,
      );

      if (!categories.has(el.category)) {
        let unit = 'ea';
        if (el.category.includes('Wall') || el.category.includes('Slab') || el.category.includes('Room') || el.category.includes('Ceiling') || el.category.includes('Roof')) {
          unit = 'm²';
        }
        if (discipline === 'structural' && (el.category === 'Beams' || el.category === 'Columns' || el.category === 'Foundations' || el.category === 'Structural Slabs')) {
          unit = 'm³';
        }
        categories.set(el.category, unit);
      }
    }

    // Ensure configurable cost rate rows exist (defaulting to 0 — user must configure rates)
    const upsertRate = db.prepare(
      `INSERT OR IGNORE INTO cost_rates (id, project_id, discipline, category, unit, material_rate, labour_rate, equipment_rate, rate_source, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, 0, 'Unconfigured (Enter Project Rate)', ?)`,
    );
    categories.forEach((unit, category) => {
      upsertRate.run(
        `rate_${projectId}_${category.replace(/[^a-zA-Z0-9]/g, '_')}`,
        projectId,
        discipline,
        category,
        unit,
        now,
      );
    });

    db.prepare(`UPDATE projects SET updated_at = ?, floors = ? WHERE id = ?`).run(
      now,
      Math.max(1, parsed.storeys.length),
      projectId,
    );

    db.prepare(
      `INSERT INTO project_history (id, project_id, action, details, actor, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      projectId,
      `Uploaded IFC Model v${nextVersion}`,
      `${fileName} (${parsed.schemaVersion}, ${parsed.elements.length} elements, ${parsed.storeys.length} storeys)`,
      uploadedBy,
      now,
    );
  });

  insertRev();

  recordActivity(
    discipline,
    `Model Revision v${nextVersion} Processed`,
    `${project.name}: ${fileName} (${parsed.elements.length} ${discipline} elements extracted via web-ifc)`,
    projectId,
  );
  recordNotification(
    discipline,
    'info',
    `${discipline === 'architectural' ? 'Architectural' : 'Structural'} IFC v${nextVersion} Ready`,
    `Parsed ${parsed.elements.length} elements across ${parsed.storeys.length} levels from ${fileName}.`,
  );

  return {
    id: revId,
    projectId,
    discipline,
    version: nextVersion,
    fileName,
    fileSize: buffer.byteLength,
    schemaVersion: parsed.schemaVersion,
    units: parsed.units,
    uploadedBy,
    notes,
    status: 'processed',
    elementCount: parsed.elements.length,
    storeyCount: parsed.storeys.length,
    storeys: parsed.storeys,
    coordinatesOrigin: parsed.coordinatesOrigin,
    diff,
    createdAt: now,
  };
}
