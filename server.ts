import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { db, recordActivity, recordNotification } from './server/db.ts';
import { ingestIfcRevision } from './server/ifcIngest.ts';
import { seedInitialModelsIfEmpty } from './server/seed.ts';
import { detectGeometricClashes } from './server/clashEngine.ts';
import {
  analyzeClashWithGemini,
  askDisciplineAssistant,
  formatCleanAiError,
} from './server/geminiService.ts';
import {
  generateArchitecturalSampleIfc,
  generateParametricArchitecturalIfc,
  generateParametricStructuralIfc,
  generateStructuralSampleIfc,
} from './server/sampleIfc.ts';
import type {
  BimElement,
  CoordinationClash,
  Discipline,
  MeasurementUnit,
  ModelRevision,
} from './src/types/bim.ts';

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '25mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.originalname.toLowerCase().endsWith('.ifc')) {
      cb(new Error('Only .ifc (IFC2x3 / IFC4) files are supported.'));
      return;
    }
    cb(null, true);
  },
});

function rowToElement(r: Record<string, unknown>): BimElement {
  return {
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
    properties: JSON.parse(String(r.properties_json || '{}')),
    bbox: JSON.parse(String(r.bbox_json || '{"min":[0,0,0],"max":[0,0,0]}')),
    mesh: r.mesh_json ? JSON.parse(String(r.mesh_json)) : null,
  };
}

function rowToRevision(r: Record<string, unknown>): ModelRevision {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    discipline: String(r.discipline) as Discipline,
    version: Number(r.version),
    fileName: String(r.file_name),
    fileSize: Number(r.file_size),
    schemaVersion: String(r.schema_version),
    units: String(r.units),
    uploadedBy: String(r.uploaded_by),
    notes: String(r.notes),
    status: String(r.status) as 'processed' | 'failed',
    elementCount: Number(r.element_count),
    storeyCount: Number(r.storey_count),
    storeys: JSON.parse(String(r.storeys_json || '[]')),
    coordinatesOrigin: JSON.parse(String(r.coordinates_origin_json || '[0,0,0]')),
    diff: r.diff_json ? JSON.parse(String(r.diff_json)) : null,
    createdAt: String(r.created_at),
  };
}

function rowToClash(r: Record<string, unknown>): CoordinationClash {
  return {
    id: String(r.id),
    clashCode: String(r.clash_code),
    archSnapshotId: String(r.arch_snapshot_id),
    structSnapshotId: String(r.struct_snapshot_id),
    archElementId: String(r.arch_element_id),
    archGlobalId: String(r.arch_global_id),
    archElementName: String(r.arch_element_name),
    archElementType: String(r.arch_element_type),
    archStorey: String(r.arch_storey),
    structElementId: String(r.struct_element_id),
    structGlobalId: String(r.struct_global_id),
    structElementName: String(r.struct_element_name),
    structElementType: String(r.struct_element_type),
    structStorey: String(r.struct_storey),
    location: JSON.parse(String(r.location_json || '[0,0,0]')),
    overlapDimensions: JSON.parse(String(r.overlap_dimensions_json || '[0,0,0]')),
    overlapVolume: Number(r.overlap_volume),
    severity: String(r.severity) as CoordinationClash['severity'],
    status: String(r.status) as CoordinationClash['status'],
    aiRecommendation: String(r.ai_recommendation || ''),
    aiAlternatives: JSON.parse(String(r.ai_alternatives_json || '[]')),
    engineeringConsiderations: String(r.engineering_considerations || ''),
    safetyNotice: String(r.safety_notice || ''),
    solutionSource: String(r.solution_source || '') as CoordinationClash['solutionSource'],
    reviewedBy: String(r.reviewed_by || ''),
    reviewNotes: String(r.review_notes || ''),
    updatedAt: String(r.updated_at),
  };
}

function isDiscipline(val: string): val is Discipline {
  return val === 'architectural' || val === 'structural';
}

// 1. Dashboard Summary per independent discipline
app.get('/api/dashboard/:discipline', (req, res) => {
  const { discipline } = req.params;
  if (!isDiscipline(discipline)) {
    res.status(400).json({ error: 'Invalid discipline' });
    return;
  }

  const projects = db
    .prepare(
      `SELECT p.*,
        (SELECT id FROM model_revisions r WHERE r.project_id = p.id ORDER BY r.version DESC LIMIT 1) as latestRevisionId,
        (SELECT version FROM model_revisions r WHERE r.project_id = p.id ORDER BY r.version DESC LIMIT 1) as latestVersion,
        (SELECT COUNT(*) FROM model_revisions r WHERE r.project_id = p.id) as modelCount,
        (SELECT element_count FROM model_revisions r WHERE r.project_id = p.id ORDER BY r.version DESC LIMIT 1) as elementCount
      FROM projects p WHERE p.discipline = ? ORDER BY p.updated_at DESC`,
    )
    .all(discipline) as Array<Record<string, unknown>>;

  const formattedProjects = projects.map((p) => ({
    id: String(p.id),
    discipline: String(p.discipline) as Discipline,
    name: String(p.name),
    description: String(p.description),
    location: String(p.location),
    buildingType: String(p.building_type),
    floors: Number(p.floors),
    width: Number(p.width),
    length: Number(p.length),
    height: Number(p.height),
    units: String(p.units) as MeasurementUnit,
    currency: String(p.currency || 'USD'),
    status: String(p.status),
    createdAt: String(p.created_at),
    updatedAt: String(p.updated_at),
    latestRevisionId: p.latestRevisionId ? String(p.latestRevisionId) : null,
    latestVersion: p.latestVersion ? Number(p.latestVersion) : 0,
    modelCount: Number(p.modelCount || 0),
    elementCount: Number(p.elementCount || 0),
  }));

  const recentUploads = (
    db
      .prepare(
        `SELECT r.*, p.name as projectName FROM model_revisions r
         JOIN projects p ON p.id = r.project_id
         WHERE r.discipline = ? ORDER BY r.created_at DESC LIMIT 8`,
      )
      .all(discipline) as Array<Record<string, unknown>>
  ).map((r) => ({ ...rowToRevision(r), projectName: String(r.projectName) }));

  const activities = db
    .prepare(`SELECT * FROM activities WHERE discipline = ? ORDER BY created_at DESC LIMIT 12`)
    .all(discipline) as Array<Record<string, unknown>>;

  const notifications = db
    .prepare(`SELECT * FROM notifications WHERE discipline = ? ORDER BY created_at DESC LIMIT 12`)
    .all(discipline) as Array<Record<string, unknown>>;

  const totalModelsRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM model_revisions WHERE discipline = ?`)
    .get(discipline) as { cnt: number };

  const totalFloors = formattedProjects.reduce((acc, p) => acc + p.floors, 0);
  const totalElements = formattedProjects.reduce((acc, p) => acc + (p.elementCount || 0), 0);

  let clashSummary = undefined;
  if (discipline === 'structural') {
    const allClashes = (
      db.prepare(`SELECT * FROM coordination_clashes ORDER BY updated_at DESC`).all() as Array<
        Record<string, unknown>
      >
    ).map(rowToClash);
    clashSummary = {
      total: allClashes.length,
      unresolved: allClashes.filter((c) => c.status === 'Unresolved' || c.status === 'In Review').length,
      resolved: allClashes.filter((c) => c.status === 'Resolved' || c.status === 'Approved Solution').length,
      aiSolutions: allClashes.filter((c) => Boolean(c.aiRecommendation)).length,
    };
  }

  res.json({
    stats: {
      totalProjects: formattedProjects.length,
      activeProjects: formattedProjects.filter((p) => p.status === 'active').length,
      completedProjects: formattedProjects.filter((p) => p.status === 'completed').length,
      totalModels: totalModelsRow.cnt,
      totalFloors,
      totalElements,
      clashSummary,
    },
    projects: formattedProjects,
    recentUploads,
    activities: activities.map((a) => ({
      id: String(a.id),
      discipline: String(a.discipline),
      projectId: a.project_id ? String(a.project_id) : undefined,
      title: String(a.title),
      detail: String(a.detail),
      createdAt: String(a.created_at),
    })),
    notifications: notifications.map((n) => ({
      id: String(n.id),
      discipline: String(n.discipline),
      severity: String(n.severity),
      title: String(n.title),
      message: String(n.message),
      read: Boolean(n.read),
      createdAt: String(n.created_at),
    })),
  });
});

// 2. Projects CRUD & History
app.post('/api/projects', (req, res) => {
  const {
    discipline,
    name,
    description = '',
    location = '',
    buildingType = '',
    floors = 1,
    width = 20,
    length = 30,
    height = 10,
    units = 'meters',
    currency = 'USD',
    status = 'active',
  } = req.body || {};

  if (!isDiscipline(discipline) || !name || typeof name !== 'string') {
    res.status(400).json({ error: 'Valid discipline and project name are required.' });
    return;
  }

  const normalizedCurrency =
    typeof currency === 'string' && /^[A-Z]{3}$/i.test(currency.trim())
      ? currency.trim().toUpperCase()
      : 'USD';

  const now = new Date().toISOString();
  const id = `proj_${discipline.slice(0, 4)}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  db.prepare(
    `INSERT INTO projects (id, discipline, name, description, location, building_type, floors, width, length, height, units, currency, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    discipline,
    name.trim(),
    String(description),
    String(location),
    String(buildingType),
    Math.max(1, Number(floors) || 1),
    Math.max(0, Number(width) || 0),
    Math.max(0, Number(length) || 0),
    Math.max(0, Number(height) || 0),
    ['meters', 'millimeters', 'feet'].includes(units) ? units : 'meters',
    normalizedCurrency,
    ['active', 'completed', 'archived'].includes(status) ? status : 'active',
    now,
    now,
  );

  db.prepare(
    `INSERT INTO project_history (id, project_id, action, details, actor, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    `hist_${Date.now()}`,
    id,
    'Project Created',
    `Initialized ${discipline} BIM workspace for ${name.trim()}`,
    'Workspace User',
    now,
  );

  recordActivity(discipline, 'Project Created', `Created ${name.trim()} (${location || 'Location pending'})`, id);
  res.status(201).json({ id });
});

app.put('/api/projects/:id', (req, res) => {
  const { id } = req.params;
  const existing = db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }

  const {
    name = existing.name,
    description = existing.description,
    location = existing.location,
    buildingType = existing.building_type,
    floors = existing.floors,
    width = existing.width,
    length = existing.length,
    height = existing.height,
    units = existing.units,
    currency = existing.currency || 'USD',
    status = existing.status,
  } = req.body || {};

  const normalizedCurrency =
    typeof currency === 'string' && /^[A-Z]{3}$/i.test(currency.trim())
      ? currency.trim().toUpperCase()
      : String(existing.currency || 'USD');

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE projects SET name = ?, description = ?, location = ?, building_type = ?, floors = ?, width = ?, length = ?, height = ?, units = ?, currency = ?, status = ?, updated_at = ? WHERE id = ?`,
  ).run(
    String(name).trim(),
    String(description),
    String(location),
    String(buildingType),
    Math.max(1, Number(floors) || 1),
    Math.max(0, Number(width) || 0),
    Math.max(0, Number(length) || 0),
    Math.max(0, Number(height) || 0),
    ['meters', 'millimeters', 'feet'].includes(units) ? units : 'meters',
    normalizedCurrency,
    ['active', 'completed', 'archived'].includes(status) ? status : 'active',
    now,
    id,
  );

  db.prepare(
    `INSERT INTO project_history (id, project_id, action, details, actor, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    `hist_${Date.now()}`,
    id,
    'Project Metadata Updated',
    `Updated specification (${floors} floors, ${width}x${length}x${height} ${units}, ${normalizedCurrency}, status: ${status})`,
    'Workspace User',
    now,
  );

  recordActivity(
    String(existing.discipline) as Discipline,
    'Project Updated',
    `Saved configuration for ${String(name).trim()}`,
    id,
  );

  res.json({ ok: true });
});

app.delete('/api/projects/:id', (req, res) => {
  const { id } = req.params;
  const existing = db.prepare(`SELECT name, discipline FROM projects WHERE id = ?`).get(id) as
    | { name: string; discipline: Discipline }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  db.prepare(`DELETE FROM projects WHERE id = ?`).run(id);
  recordActivity(existing.discipline, 'Project Deleted', `Removed project ${existing.name}`);
  res.json({ ok: true });
});

app.get('/api/projects/:id/history', (req, res) => {
  const rows = db
    .prepare(`SELECT * FROM project_history WHERE project_id = ? ORDER BY created_at DESC`)
    .all(req.params.id) as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      action: String(r.action),
      details: String(r.details),
      actor: String(r.actor),
      createdAt: String(r.created_at),
    })),
  );
});

// 3. Real IFC Model Upload, Revisions, Elements & Sample Import
app.post('/api/models/upload', upload.single('file'), async (req, res) => {
  try {
    const file = req.file;
    const { projectId, discipline, uploadedBy = 'Project User', notes = '' } = req.body || {};

    if (!file) {
      res.status(400).json({ error: 'No .ifc file provided.' });
      return;
    }
    if (!projectId || !isDiscipline(discipline)) {
      res.status(400).json({ error: 'Valid projectId and discipline are required.' });
      return;
    }

    const revision = await ingestIfcRevision({
      projectId: String(projectId),
      discipline,
      fileName: file.originalname,
      buffer: new Uint8Array(file.buffer),
      uploadedBy: String(uploadedBy),
      notes: String(notes),
    });

    res.status(201).json(revision);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to process IFC model.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/models/import-sample', async (req, res) => {
  try {
    const { projectId, discipline, variant = 'v2', uploadedBy = 'BIM Lead', notes = '' } = req.body || {};
    if (!projectId || !isDiscipline(discipline)) {
      res.status(400).json({ error: 'Valid projectId and discipline required.' });
      return;
    }
    const v = variant === 'v1' ? 'v1' : 'v2';
    const ifcContent =
      discipline === 'architectural'
        ? generateArchitecturalSampleIfc(v)
        : generateStructuralSampleIfc(v);
    const fileName = `Apex_Civic_Pavilion_${discipline === 'architectural' ? 'Arch' : 'Struct'}_${v}.ifc`;

    const revision = await ingestIfcRevision({
      projectId: String(projectId),
      discipline,
      fileName,
      buffer: new TextEncoder().encode(ifcContent),
      uploadedBy: String(uploadedBy),
      notes:
        String(notes) ||
        `Imported ${v.toUpperCase()} IFC4 revision via web-ifc geometry & property extractor.`,
    });
    res.status(201).json(revision);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Sample import failed' });
  }
});

app.post('/api/models/generate', async (req, res) => {
  try {
    const body = req.body || {};
    const {
      projectId,
      discipline,
      modelName,
      uploadedBy = 'BIM Modeler',
      notes = '',
      publishToCoordination = false,
    } = body;

    if (!projectId || !isDiscipline(discipline)) {
      res.status(400).json({ error: 'Valid projectId and discipline are required.' });
      return;
    }

    const project = db
      .prepare(`SELECT id, name, width, length, floors, height FROM projects WHERE id = ?`)
      .get(String(projectId)) as
      | { id: string; name: string; width: number; length: number; floors: number; height: number }
      | undefined;

    if (!project) {
      res.status(404).json({ error: 'Target project not found.' });
      return;
    }

    const width = Number(body.width) || project.width || 24;
    const length = Number(body.length) || project.length || 16;
    const floors = Math.max(1, Math.round(Number(body.floors) || project.floors || 3));
    const floorHeight = Number(body.floorHeight) || Math.max(3.0, Number(((project.height || floors * 3.6) / floors).toFixed(2)));
    const resolvedModelName = String(modelName || project.name).trim() || project.name;

    let ifcContent: string;
    let summaryNote: string;

    if (discipline === 'architectural') {
      const partitionLayout =
        body.partitionLayout === 'multi_zone' || body.partitionLayout === 'open_plan'
          ? body.partitionLayout
          : 'central_spine';
      const facadeStyle =
        body.facadeStyle === 'all_curtain_wall' || body.facadeStyle === 'punched_precast'
          ? body.facadeStyle
          : 'mixed_curtain_wall';
      const doorHeight = Number(body.doorHeight) || 2.4;
      const includeStaircase = body.includeStaircase !== false;

      ifcContent = generateParametricArchitecturalIfc({
        modelName: resolvedModelName,
        width,
        length,
        floors,
        floorHeight,
        partitionLayout,
        doorHeight,
        facadeStyle,
        includeStaircase,
      });
      summaryNote =
        String(notes).trim() ||
        `Generated parametric Architectural IFC4 (${width}m x ${length}m, ${floors} floors @ ${floorHeight}m, ${partitionLayout}, ${facadeStyle}).`;
    } else {
      const baysX = Math.max(2, Math.min(8, Math.round(Number(body.baysX) || 4)));
      const baysY = Math.max(1, Math.min(5, Math.round(Number(body.baysY) || 2)));
      const columnSizeMm = Number(body.columnSizeMm) || 450;
      const beamDepthMm = Number(body.beamDepthMm) || 650;
      const includeLateralBracing = body.includeLateralBracing !== false;
      const includeFootings = body.includeFootings !== false;

      ifcContent = generateParametricStructuralIfc({
        modelName: resolvedModelName,
        width,
        length,
        floors,
        floorHeight,
        baysX,
        baysY,
        columnSizeMm,
        beamDepthMm,
        includeLateralBracing,
        includeFootings,
      });
      summaryNote =
        String(notes).trim() ||
        `Generated parametric Structural IFC4 (${width}m x ${length}m, ${floors} floors, ${baysX}x${baysY} bays, Col ${columnSizeMm}mm, Beam ${beamDepthMm}mm).`;
    }

    const safeBase = resolvedModelName.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Model';
    const fileName = `${safeBase}_${discipline === 'architectural' ? 'Arch' : 'Struct'}_Gen.ifc`;

    const revision = await ingestIfcRevision({
      projectId: String(projectId),
      discipline,
      fileName,
      buffer: new TextEncoder().encode(ifcContent),
      uploadedBy: String(uploadedBy),
      notes: summaryNote,
    });

    if (publishToCoordination) {
      publishRevisionToCoordination(revision.id);
    }

    res.status(201).json(revision);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate BIM model.' });
  }
});

app.get('/api/samples/:discipline/:variant', (req, res) => {
  const { discipline, variant } = req.params;
  if (!isDiscipline(discipline)) {
    res.status(400).json({ error: 'Invalid discipline' });
    return;
  }
  const v = variant === 'v2' ? 'v2' : 'v1';
  const content =
    discipline === 'architectural'
      ? generateArchitecturalSampleIfc(v)
      : generateStructuralSampleIfc(v);
  res.setHeader('Content-Type', 'application/x-step');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="Apex_Civic_Pavilion_${discipline}_${v}.ifc"`,
  );
  res.send(content);
});

app.get('/api/revisions/:projectId', (req, res) => {
  const rows = db
    .prepare(`SELECT * FROM model_revisions WHERE project_id = ? ORDER BY version DESC`)
    .all(req.params.projectId) as Array<Record<string, unknown>>;
  res.json(rows.map(rowToRevision));
});

app.get('/api/revisions/:revisionId/elements', (req, res) => {
  const rev = db
    .prepare(`SELECT * FROM model_revisions WHERE id = ?`)
    .get(req.params.revisionId) as Record<string, unknown> | undefined;
  if (!rev) {
    res.status(404).json({ error: 'Revision not found' });
    return;
  }
  const rows = db
    .prepare(`SELECT * FROM bim_elements WHERE revision_id = ? ORDER BY elevation ASC, name ASC`)
    .all(req.params.revisionId) as Array<Record<string, unknown>>;
  res.json({
    revision: rowToRevision(rev),
    elements: rows.map(rowToElement),
  });
});

app.get('/api/revisions/:revisionId/download', (req, res) => {
  const rev = db
    .prepare(`SELECT file_name, file_path FROM model_revisions WHERE id = ?`)
    .get(req.params.revisionId) as { file_name: string; file_path: string } | undefined;
  if (!rev || !fs.existsSync(rev.file_path)) {
    res.status(404).json({ error: 'Original IFC file not found' });
    return;
  }
  res.download(rev.file_path, rev.file_name);
});

// 4. Configurable Cost Rates (Zero Invented Market Prices)
app.get('/api/cost-rates/:projectId', (req, res) => {
  const rows = db
    .prepare(`SELECT * FROM cost_rates WHERE project_id = ? ORDER BY category ASC`)
    .all(req.params.projectId) as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      discipline: String(r.discipline) as Discipline,
      category: String(r.category),
      unit: String(r.unit),
      materialRate: Number(r.material_rate),
      labourRate: Number(r.labour_rate),
      equipmentRate: Number(r.equipment_rate),
      rateSource: String(r.rate_source),
      updatedAt: String(r.updated_at),
    })),
  );
});

app.put('/api/cost-rates/:projectId', (req, res) => {
  const { projectId } = req.params;
  const { discipline, rates } = req.body || {};
  if (!isDiscipline(discipline) || !Array.isArray(rates)) {
    res.status(400).json({ error: 'Valid discipline and rates array required.' });
    return;
  }
  const now = new Date().toISOString();
  const upsert = db.prepare(
    `INSERT INTO cost_rates (id, project_id, discipline, category, unit, material_rate, labour_rate, equipment_rate, rate_source, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, discipline, category) DO UPDATE SET
       unit = excluded.unit,
       material_rate = excluded.material_rate,
       labour_rate = excluded.labour_rate,
       equipment_rate = excluded.equipment_rate,
       rate_source = excluded.rate_source,
       updated_at = excluded.updated_at`,
  );

  const tx = db.transaction(() => {
    for (const r of rates) {
      if (!r.category) continue;
      upsert.run(
        r.id || `rate_${projectId}_${String(r.category).replace(/[^a-zA-Z0-9]/g, '_')}`,
        projectId,
        discipline,
        String(r.category),
        String(r.unit || 'ea'),
        Math.max(0, Number(r.materialRate) || 0),
        Math.max(0, Number(r.labourRate) || 0),
        Math.max(0, Number(r.equipmentRate) || 0),
        String(r.rateSource || 'User Configured'),
        now,
      );
    }
  });
  tx();

  recordActivity(discipline, 'Cost Rates Updated', `Updated ${rates.length} BOQ unit rates`, projectId);
  res.json({ ok: true });
});

// 5. Model Coordination Connection & Clash Detection
function publishRevisionToCoordination(revisionId: string): { ok: boolean; snapshotId: string } {
  const rev = db
    .prepare(
      `SELECT r.*, p.name as projectName FROM model_revisions r JOIN projects p ON p.id = r.project_id WHERE r.id = ?`,
    )
    .get(revisionId) as Record<string, unknown> | undefined;

  if (!rev) {
    throw new Error('Revision not found');
  }

  const discipline = String(rev.discipline) as Discipline;
  const now = new Date().toISOString();
  const snapId = `snap_${discipline}_${Date.now()}`;

  db.prepare(
    `INSERT OR REPLACE INTO coordination_snapshots
     (id, discipline, project_id, project_name, revision_id, version, file_name, schema_version, units, coordinates_origin_json, element_count, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    snapId,
    discipline,
    String(rev.project_id),
    String(rev.projectName),
    String(rev.id),
    Number(rev.version),
    String(rev.file_name),
    String(rev.schema_version),
    String(rev.units),
    String(rev.coordinates_origin_json),
    Number(rev.element_count),
    now,
  );

  recordActivity(
    discipline,
    'Published to Model Coordination',
    `Sent ${String(rev.file_name)} v${Number(rev.version)} (${Number(rev.element_count)} elements) to Coordination workspace.`,
    String(rev.project_id),
  );
  recordActivity(
    'coordination',
    `${discipline === 'architectural' ? 'Architectural' : 'Structural'} Model Synced`,
    `Received ${String(rev.projectName)} v${Number(rev.version)} (${String(rev.schema_version)}, ${String(rev.units)}).`,
  );

  return { ok: true, snapshotId: snapId };
}

function executeCoordinationClashDetection(): CoordinationClash[] {
  const snaps = db.prepare(`SELECT * FROM coordination_snapshots`).all() as Array<
    Record<string, unknown>
  >;
  const archSnap = snaps.find((s) => s.discipline === 'architectural');
  const structSnap = snaps.find((s) => s.discipline === 'structural');

  if (!archSnap || !structSnap) {
    throw new Error('Both Architectural and Structural models must be published or selected for Model Coordination first.');
  }

  const archEls = (
    db
      .prepare(`SELECT * FROM bim_elements WHERE revision_id = ?`)
      .all(String(archSnap.revision_id)) as Array<Record<string, unknown>>
  ).map(rowToElement);

  const structEls = (
    db
      .prepare(`SELECT * FROM bim_elements WHERE revision_id = ?`)
      .all(String(structSnap.revision_id)) as Array<Record<string, unknown>>
  ).map(rowToElement);

  const detected = detectGeometricClashes(archEls, structEls);
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM coordination_clashes`).run();
    const insertClash = db.prepare(
      `INSERT INTO coordination_clashes (
        id, clash_code, arch_snapshot_id, struct_snapshot_id,
        arch_element_id, arch_global_id, arch_element_name, arch_element_type, arch_storey,
        struct_element_id, struct_global_id, struct_element_name, struct_element_type, struct_storey,
        location_json, overlap_dimensions_json, overlap_volume, severity, status,
        ai_recommendation, ai_alternatives_json, engineering_considerations, safety_notice, solution_source,
        reviewed_by, review_notes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Unresolved', '', '[]', '', '', '', '', '', ?)`,
    );

    for (const c of detected) {
      insertClash.run(
        `clh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        c.clashCode,
        String(archSnap.id),
        String(structSnap.id),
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
  });
  tx();

  recordActivity(
    'coordination',
    'Clash Detection Run Completed',
    `Analyzed ${archEls.length} architectural vs ${structEls.length} structural elements: ${detected.length} clashes detected.`,
  );
  recordNotification(
    'structural',
    detected.length > 0 ? 'warning' : 'info',
    `Coordination Sync: ${detected.length} Clashes`,
    `Model Coordination detected ${detected.length} structural-architectural clashes.`,
  );

  return (
    db.prepare(`SELECT * FROM coordination_clashes ORDER BY clash_code ASC`).all() as Array<
      Record<string, unknown>
    >
  ).map(rowToClash);
}

app.post('/api/coordination/publish', (req, res) => {
  const { revisionId } = req.body || {};
  if (!revisionId) {
    res.status(400).json({ error: 'revisionId is required' });
    return;
  }
  try {
    const result = publishRevisionToCoordination(String(revisionId));
    res.json(result);
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Revision not found' });
  }
});

app.get('/api/coordination/state', (_req, res) => {
  const snaps = db.prepare(`SELECT * FROM coordination_snapshots`).all() as Array<
    Record<string, unknown>
  >;

  const archSnap = snaps.find((s) => s.discipline === 'architectural');
  const structSnap = snaps.find((s) => s.discipline === 'structural');

  const formatSnap = (s: Record<string, unknown> | undefined) =>
    s
      ? {
          id: String(s.id),
          discipline: String(s.discipline) as Discipline,
          projectId: String(s.project_id),
          projectName: String(s.project_name),
          revisionId: String(s.revision_id),
          version: Number(s.version),
          fileName: String(s.file_name),
          schemaVersion: String(s.schema_version),
          units: String(s.units),
          coordinatesOrigin: JSON.parse(String(s.coordinates_origin_json || '[0,0,0]')),
          elementCount: Number(s.element_count),
          publishedAt: String(s.published_at),
        }
      : null;

  const archSnapshot = formatSnap(archSnap);
  const structSnapshot = formatSnap(structSnap);

  const archElements = archSnapshot
    ? (
        db
          .prepare(`SELECT * FROM bim_elements WHERE revision_id = ?`)
          .all(archSnapshot.revisionId) as Array<Record<string, unknown>>
      ).map(rowToElement)
    : [];

  const structElements = structSnapshot
    ? (
        db
          .prepare(`SELECT * FROM bim_elements WHERE revision_id = ?`)
          .all(structSnapshot.revisionId) as Array<Record<string, unknown>>
      ).map(rowToElement)
    : [];

  const clashes = (
    db.prepare(`SELECT * FROM coordination_clashes ORDER BY clash_code ASC`).all() as Array<
      Record<string, unknown>
    >
  ).map(rowToClash);

  const activities = db
    .prepare(`SELECT * FROM activities WHERE discipline = 'coordination' ORDER BY created_at DESC LIMIT 12`)
    .all() as Array<Record<string, unknown>>;

  res.json({
    archSnapshot,
    structSnapshot,
    archElements,
    structElements,
    clashes,
    activities: activities.map((a) => ({
      id: String(a.id),
      discipline: String(a.discipline),
      title: String(a.title),
      detail: String(a.detail),
      createdAt: String(a.created_at),
    })),
  });
});

app.post('/api/coordination/detect-clashes', (_req, res) => {
  try {
    const savedClashes = executeCoordinationClashDetection();
    res.json({ clashes: savedClashes });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Clash detection failed.',
    });
  }
});

app.post('/api/coordination/combine', (req, res) => {
  try {
    const { archRevisionId, structRevisionId } = req.body || {};
    if (archRevisionId) {
      publishRevisionToCoordination(String(archRevisionId));
    }
    if (structRevisionId) {
      publishRevisionToCoordination(String(structRevisionId));
    }
    const savedClashes = executeCoordinationClashDetection();
    res.json({ clashes: savedClashes });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to combine models and identify clashes.',
    });
  }
});

app.post('/api/coordination/analyze-clashes', async (req, res) => {
  try {
    const { clashId, force = false } = req.body || {};
    const rows = clashId
      ? (db.prepare(`SELECT * FROM coordination_clashes WHERE id = ?`).all(clashId) as Array<
          Record<string, unknown>
        >)
      : (db
          .prepare(`SELECT * FROM coordination_clashes ORDER BY clash_code ASC`)
          .all() as Array<Record<string, unknown>>);

    if (rows.length === 0) {
      res.status(404).json({ error: 'No clashes found to analyze.' });
      return;
    }

    const updated: CoordinationClash[] = [];
    let apiCallsMade = 0;

    for (const row of rows) {
      const clash = rowToClash(row);

      // Save finished solutions so they are not regenerated unless explicitly forced for a single clash
      if (!force && clash.aiRecommendation && clash.aiRecommendation.trim().length > 0) {
        updated.push(clash);
        continue;
      }

      if (apiCallsMade > 0) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      apiCallsMade += 1;

      const archRow = db
        .prepare(`SELECT * FROM bim_elements WHERE id = ?`)
        .get(clash.archElementId) as Record<string, unknown> | undefined;
      const structRow = db
        .prepare(`SELECT * FROM bim_elements WHERE id = ?`)
        .get(clash.structElementId) as Record<string, unknown> | undefined;

      const aiOut = await analyzeClashWithGemini(
        clash,
        archRow ? rowToElement(archRow) : undefined,
        structRow ? rowToElement(structRow) : undefined,
      );

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE coordination_clashes
         SET ai_recommendation = ?, ai_alternatives_json = ?, engineering_considerations = ?, safety_notice = ?, solution_source = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        aiOut.recommendation,
        JSON.stringify(aiOut.alternatives || []),
        aiOut.engineeringConsiderations,
        aiOut.safetyNotice,
        aiOut.solutionSource,
        now,
        clash.id,
      );

      updated.push({
        ...clash,
        aiRecommendation: aiOut.recommendation,
        aiAlternatives: aiOut.alternatives || [],
        engineeringConsiderations: aiOut.engineeringConsiderations,
        safetyNotice: aiOut.safetyNotice,
        solutionSource: aiOut.solutionSource,
        updatedAt: now,
      });
    }

    if (apiCallsMade > 0) {
      recordActivity(
        'coordination',
        'AI Clash Solutions Generated',
        `Analyzed ${apiCallsMade} clash(es) using structural & architectural IFC geometry.`,
      );
      recordActivity(
        'structural',
        'AI Clash Solutions Received',
        `Updated ${apiCallsMade} clash solution(s) from Model Coordination for engineer review.`,
      );
    }

    res.json({ analyzed: updated });
  } catch (err) {
    res.status(500).json({ error: formatCleanAiError(err) });
  }
});

app.patch('/api/clashes/:clashId', (req, res) => {
  const { clashId } = req.params;
  const { status, reviewedBy, reviewNotes } = req.body || {};

  const existing = db.prepare(`SELECT * FROM coordination_clashes WHERE id = ?`).get(clashId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Clash not found' });
    return;
  }

  const validStatuses = ['Unresolved', 'In Review', 'Approved Solution', 'Resolved'];
  const nextStatus = validStatuses.includes(status) ? status : String(existing.status);
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE coordination_clashes SET status = ?, reviewed_by = ?, review_notes = ?, updated_at = ? WHERE id = ?`,
  ).run(
    nextStatus,
    reviewedBy !== undefined ? String(reviewedBy) : String(existing.reviewed_by),
    reviewNotes !== undefined ? String(reviewNotes) : String(existing.review_notes),
    now,
    clashId,
  );

  recordActivity(
    'structural',
    `Clash ${String(existing.clash_code)} Updated`,
    `Status set to "${nextStatus}" by ${reviewedBy || 'Structural Engineer'}.`,
  );

  const row = db.prepare(`SELECT * FROM coordination_clashes WHERE id = ?`).get(clashId) as Record<
    string,
    unknown
  >;
  res.json(rowToClash(row));
});

// 6. AI Discipline Assistant (Architectural & Structural)
app.post('/api/ai/assistant', async (req, res) => {
  try {
    const {
      discipline,
      projectId,
      revisionId,
      question,
      selectedElementId,
      history = [],
    } = req.body || {};

    if (!isDiscipline(discipline) || !projectId || !question) {
      res.status(400).json({ error: 'discipline, projectId, and question are required.' });
      return;
    }

    const project = db.prepare(`SELECT name FROM projects WHERE id = ?`).get(projectId) as
      | { name: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const revRow = revisionId
      ? (db.prepare(`SELECT * FROM model_revisions WHERE id = ?`).get(revisionId) as
          | Record<string, unknown>
          | undefined)
      : (db
          .prepare(
            `SELECT * FROM model_revisions WHERE project_id = ? ORDER BY version DESC LIMIT 1`,
          )
          .get(projectId) as Record<string, unknown> | undefined);

    const revision = revRow ? rowToRevision(revRow) : null;
    const elements = revision
      ? (
          db
            .prepare(`SELECT * FROM bim_elements WHERE revision_id = ?`)
            .all(revision.id) as Array<Record<string, unknown>>
        ).map(rowToElement)
      : [];

    const selectedElement = selectedElementId
      ? elements.find((e) => e.id === selectedElementId) || null
      : null;

    const clashes = (
      db.prepare(`SELECT * FROM coordination_clashes ORDER BY clash_code ASC`).all() as Array<
        Record<string, unknown>
      >
    ).map(rowToClash);

    const answer = await askDisciplineAssistant({
      discipline,
      projectName: project.name,
      revision,
      elements,
      selectedElement,
      clashes,
      question: String(question),
      history: Array.isArray(history) ? history : [],
    });

    res.json({ answer });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI assistant request failed.' });
  }
});

// 7. Notifications
app.patch('/api/notifications/:id/read', (req, res) => {
  db.prepare(`UPDATE notifications SET read = 1 WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

async function startServer() {
  await seedInitialModelsIfEmpty();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StrataBIM server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
