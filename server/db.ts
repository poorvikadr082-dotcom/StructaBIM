import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export const DB_PATH = path.join(DATA_DIR, 'stratabim.db');
export const UPLOADS_ROOT = UPLOAD_DIR;

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    discipline TEXT NOT NULL CHECK(discipline IN ('architectural', 'structural')),
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    building_type TEXT NOT NULL DEFAULT '',
    floors INTEGER NOT NULL DEFAULT 1,
    width REAL NOT NULL DEFAULT 0,
    length REAL NOT NULL DEFAULT 0,
    height REAL NOT NULL DEFAULT 0,
    units TEXT NOT NULL DEFAULT 'meters',
    currency TEXT NOT NULL DEFAULT 'USD',
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'completed', 'archived')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS project_history (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT NOT NULL,
    actor TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS model_revisions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    discipline TEXT NOT NULL CHECK(discipline IN ('architectural', 'structural')),
    version INTEGER NOT NULL,
    file_name TEXT NOT NULL,
    file_path TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    schema_version TEXT NOT NULL,
    units TEXT NOT NULL,
    uploaded_by TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'processed',
    element_count INTEGER NOT NULL DEFAULT 0,
    storey_count INTEGER NOT NULL DEFAULT 0,
    storeys_json TEXT NOT NULL DEFAULT '[]',
    coordinates_origin_json TEXT NOT NULL DEFAULT '[0,0,0]',
    diff_json TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS bim_elements (
    id TEXT PRIMARY KEY,
    revision_id TEXT NOT NULL,
    express_id INTEGER NOT NULL,
    global_id TEXT NOT NULL,
    ifc_type TEXT NOT NULL,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    tag TEXT NOT NULL DEFAULT '',
    storey TEXT NOT NULL DEFAULT 'Unassigned',
    elevation REAL NOT NULL DEFAULT 0,
    length REAL NOT NULL DEFAULT 0,
    width REAL NOT NULL DEFAULT 0,
    height REAL NOT NULL DEFAULT 0,
    area REAL NOT NULL DEFAULT 0,
    volume REAL NOT NULL DEFAULT 0,
    material TEXT NOT NULL DEFAULT 'Unspecified',
    properties_json TEXT NOT NULL DEFAULT '{}',
    bbox_json TEXT NOT NULL,
    mesh_json TEXT,
    FOREIGN KEY(revision_id) REFERENCES model_revisions(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_bim_elements_revision ON bim_elements(revision_id);

  CREATE TABLE IF NOT EXISTS cost_rates (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    discipline TEXT NOT NULL CHECK(discipline IN ('architectural', 'structural')),
    category TEXT NOT NULL,
    unit TEXT NOT NULL,
    material_rate REAL NOT NULL DEFAULT 0,
    labour_rate REAL NOT NULL DEFAULT 0,
    equipment_rate REAL NOT NULL DEFAULT 0,
    rate_source TEXT NOT NULL DEFAULT 'User Configured',
    updated_at TEXT NOT NULL,
    UNIQUE(project_id, discipline, category),
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS coordination_snapshots (
    id TEXT PRIMARY KEY,
    discipline TEXT NOT NULL UNIQUE CHECK(discipline IN ('architectural', 'structural')),
    project_id TEXT NOT NULL,
    project_name TEXT NOT NULL,
    revision_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    file_name TEXT NOT NULL,
    schema_version TEXT NOT NULL,
    units TEXT NOT NULL,
    coordinates_origin_json TEXT NOT NULL DEFAULT '[0,0,0]',
    element_count INTEGER NOT NULL DEFAULT 0,
    published_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS coordination_clashes (
    id TEXT PRIMARY KEY,
    clash_code TEXT NOT NULL,
    arch_snapshot_id TEXT NOT NULL,
    struct_snapshot_id TEXT NOT NULL,
    arch_element_id TEXT NOT NULL,
    arch_global_id TEXT NOT NULL,
    arch_element_name TEXT NOT NULL,
    arch_element_type TEXT NOT NULL,
    arch_storey TEXT NOT NULL,
    struct_element_id TEXT NOT NULL,
    struct_global_id TEXT NOT NULL,
    struct_element_name TEXT NOT NULL,
    struct_element_type TEXT NOT NULL,
    struct_storey TEXT NOT NULL,
    location_json TEXT NOT NULL,
    overlap_dimensions_json TEXT NOT NULL,
    overlap_volume REAL NOT NULL,
    severity TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Unresolved',
    ai_recommendation TEXT NOT NULL DEFAULT '',
    ai_alternatives_json TEXT NOT NULL DEFAULT '[]',
    engineering_considerations TEXT NOT NULL DEFAULT '',
    safety_notice TEXT NOT NULL DEFAULT '',
    solution_source TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT NOT NULL DEFAULT '',
    review_notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    discipline TEXT NOT NULL,
    project_id TEXT,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    discipline TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info',
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
`);

const clashTableCols = db
  .prepare(`PRAGMA table_info(coordination_clashes)`)
  .all() as Array<{ name: string }>;
if (!clashTableCols.some((c) => c.name === 'solution_source')) {
  db.exec(`ALTER TABLE coordination_clashes ADD COLUMN solution_source TEXT NOT NULL DEFAULT ''`);
}

const projectTableCols = db
  .prepare(`PRAGMA table_info(projects)`)
  .all() as Array<{ name: string }>;
if (!projectTableCols.some((c) => c.name === 'currency')) {
  db.exec(`ALTER TABLE projects ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD'`);
}

export function recordActivity(
  discipline: 'architectural' | 'structural' | 'coordination',
  title: string,
  detail: string,
  projectId?: string,
) {
  const id = `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO activities (id, discipline, project_id, title, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, discipline, projectId ?? null, title, detail, new Date().toISOString());
}

export function recordNotification(
  discipline: 'architectural' | 'structural' | 'coordination',
  severity: 'info' | 'warning' | 'critical',
  title: string,
  message: string,
) {
  const id = `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO notifications (id, discipline, severity, title, message, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)`,
  ).run(id, discipline, severity, title, message, new Date().toISOString());
}
