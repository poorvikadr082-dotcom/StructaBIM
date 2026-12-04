export type Discipline = 'architectural' | 'structural';

export type WorkspaceMode = 'architectural' | 'structural' | 'coordination';

export type MeasurementUnit = 'meters' | 'millimeters' | 'feet';

export interface BimProject {
  id: string;
  discipline: Discipline;
  name: string;
  description: string;
  location: string;
  buildingType: string;
  floors: number;
  width: number;
  length: number;
  height: number;
  units: MeasurementUnit;
  currency?: string;
  status: 'active' | 'completed' | 'archived';
  createdAt: string;
  updatedAt: string;
  latestRevisionId?: string | null;
  latestVersion?: number;
  modelCount?: number;
  elementCount?: number;
}

export interface ProjectHistoryItem {
  id: string;
  projectId: string;
  action: string;
  details: string;
  actor: string;
  createdAt: string;
}

export interface BoundingBox {
  min: [number, number, number];
  max: [number, number, number];
}

export interface ElementMeshData {
  positions: number[];
  normals: number[];
  indices: number[];
  color: [number, number, number, number];
}

export interface BimElement {
  id: string;
  revisionId: string;
  expressID: number;
  globalId: string;
  ifcType: string;
  category: string;
  name: string;
  description: string;
  tag: string;
  storey: string;
  elevation: number;
  length: number;
  width: number;
  height: number;
  area: number;
  volume: number;
  material: string;
  properties: Record<string, Record<string, string | number | boolean>>;
  bbox: BoundingBox;
  mesh: ElementMeshData | null;
}

export interface RevisionDiff {
  added: Array<{ globalId: string; name: string; ifcType: string; storey: string }>;
  deleted: Array<{ globalId: string; name: string; ifcType: string; storey: string }>;
  modified: Array<{ globalId: string; name: string; ifcType: string; storey: string; changes: string[] }>;
  unchangedCount: number;
}

export interface ModelRevision {
  id: string;
  projectId: string;
  discipline: Discipline;
  version: number;
  fileName: string;
  fileSize: number;
  schemaVersion: string;
  units: string;
  uploadedBy: string;
  notes: string;
  status: 'processed' | 'failed';
  elementCount: number;
  storeyCount: number;
  storeys: Array<{ name: string; elevation: number }>;
  coordinatesOrigin: [number, number, number];
  diff: RevisionDiff | null;
  createdAt: string;
}

export interface CostRateItem {
  id: string;
  projectId: string;
  discipline: Discipline;
  category: string;
  unit: string;
  materialRate: number;
  labourRate: number;
  equipmentRate: number;
  rateSource: string;
  updatedAt: string;
}

export interface CoordinationSnapshot {
  id: string;
  discipline: Discipline;
  projectId: string;
  projectName: string;
  revisionId: string;
  version: number;
  fileName: string;
  schemaVersion: string;
  units: string;
  coordinatesOrigin: [number, number, number];
  elementCount: number;
  publishedAt: string;
}

export type ClashSeverity = 'Critical' | 'Major' | 'Minor';
export type ClashReviewStatus = 'Unresolved' | 'In Review' | 'Approved Solution' | 'Resolved';

export interface ClashAlternative {
  title: string;
  disciplineOwner: string;
  impactSummary: string;
  tradeoffs: string;
}

export interface CoordinationClash {
  id: string;
  clashCode: string;
  archSnapshotId: string;
  structSnapshotId: string;
  archElementId: string;
  archGlobalId: string;
  archElementName: string;
  archElementType: string;
  archStorey: string;
  structElementId: string;
  structGlobalId: string;
  structElementName: string;
  structElementType: string;
  structStorey: string;
  location: [number, number, number];
  overlapDimensions: [number, number, number];
  overlapVolume: number;
  severity: ClashSeverity;
  status: ClashReviewStatus;
  aiRecommendation: string;
  aiAlternatives: ClashAlternative[];
  engineeringConsiderations: string;
  safetyNotice: string;
  solutionSource?: 'gemini' | 'gemini-lite' | 'fallback' | '';
  reviewedBy: string;
  reviewNotes: string;
  updatedAt: string;
}

export interface ActivityRecord {
  id: string;
  discipline: Discipline | 'coordination';
  projectId?: string;
  title: string;
  detail: string;
  createdAt: string;
}

export interface NotificationRecord {
  id: string;
  discipline: Discipline | 'coordination';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface ArchModelGenParams {
  projectId: string;
  modelName?: string;
  width: number;
  length: number;
  floors: number;
  floorHeight: number;
  partitionLayout: 'central_spine' | 'multi_zone' | 'open_plan';
  doorHeight: number;
  facadeStyle: 'mixed_curtain_wall' | 'all_curtain_wall' | 'punched_precast';
  includeStaircase: boolean;
  uploadedBy?: string;
  notes?: string;
  publishToCoordination?: boolean;
}

export interface StructModelGenParams {
  projectId: string;
  modelName?: string;
  width: number;
  length: number;
  floors: number;
  floorHeight: number;
  baysX: number;
  baysY: number;
  columnSizeMm: number;
  beamDepthMm: number;
  includeLateralBracing: boolean;
  includeFootings: boolean;
  uploadedBy?: string;
  notes?: string;
  publishToCoordination?: boolean;
}

