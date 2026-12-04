import type {
  ActivityRecord,
  ArchModelGenParams,
  BimElement,
  BimProject,
  CoordinationClash,
  CoordinationSnapshot,
  CostRateItem,
  Discipline,
  ModelRevision,
  NotificationRecord,
  ProjectHistoryItem,
  StructModelGenParams,
} from '../types/bim';

export interface DashboardResponse {
  stats: {
    totalProjects: number;
    activeProjects: number;
    completedProjects: number;
    totalModels: number;
    totalFloors: number;
    totalElements: number;
    clashSummary?: {
      total: number;
      unresolved: number;
      resolved: number;
      aiSolutions: number;
    };
  };
  projects: BimProject[];
  recentUploads: Array<ModelRevision & { projectName: string }>;
  activities: ActivityRecord[];
  notifications: NotificationRecord[];
}

export interface CoordinationStateResponse {
  archSnapshot: CoordinationSnapshot | null;
  structSnapshot: CoordinationSnapshot | null;
  archElements: BimElement[];
  structElements: BimElement[];
  clashes: CoordinationClash[];
  activities: ActivityRecord[];
}

async function handleJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const rawMsg = (data as { error?: string }).error || `Request failed (${res.status})`;
    if (typeof rawMsg === 'string' && rawMsg.trim().startsWith('{')) {
      throw new Error('The AI service is temporarily busy. Please try again.');
    }
    throw new Error(rawMsg);
  }
  return data as T;
}

export async function fetchDashboard(discipline: Discipline): Promise<DashboardResponse> {
  const res = await fetch(`/api/dashboard/${discipline}`);
  return handleJson<DashboardResponse>(res);
}

export async function createProject(payload: {
  discipline: Discipline;
  name: string;
  description: string;
  location: string;
  buildingType: string;
  floors: number;
  width: number;
  length: number;
  height: number;
  units: string;
  currency?: string;
  status: string;
}): Promise<{ id: string }> {
  const res = await fetch('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<{ id: string }>(res);
}

export async function updateProject(
  id: string,
  payload: Partial<BimProject>,
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/projects/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<{ ok: boolean }>(res);
}

export async function deleteProject(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/projects/${id}`, { method: 'DELETE' });
  return handleJson<{ ok: boolean }>(res);
}

export async function fetchProjectHistory(id: string): Promise<ProjectHistoryItem[]> {
  const res = await fetch(`/api/projects/${id}/history`);
  return handleJson<ProjectHistoryItem[]>(res);
}

export async function fetchRevisions(projectId: string): Promise<ModelRevision[]> {
  const res = await fetch(`/api/revisions/${projectId}`);
  return handleJson<ModelRevision[]>(res);
}

export async function fetchRevisionElements(
  revisionId: string,
): Promise<{ revision: ModelRevision; elements: BimElement[] }> {
  const res = await fetch(`/api/revisions/${revisionId}/elements`);
  return handleJson<{ revision: ModelRevision; elements: BimElement[] }>(res);
}

export function uploadIfcFileWithProgress(params: {
  projectId: string;
  discipline: Discipline;
  file: File;
  uploadedBy: string;
  notes: string;
  onProgress: (pct: number) => void;
}): Promise<ModelRevision> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('projectId', params.projectId);
    formData.append('discipline', params.discipline);
    formData.append('uploadedBy', params.uploadedBy);
    formData.append('notes', params.notes);
    formData.append('file', params.file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/models/upload');

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const pct = Math.round((e.loaded / e.total) * 100);
        params.onProgress(pct);
      }
    };

    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(json as ModelRevision);
        } else {
          reject(new Error(json.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error('Invalid server response during IFC processing.'));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during IFC upload.'));
    xhr.send(formData);
  });
}

export async function importSampleRevision(params: {
  projectId: string;
  discipline: Discipline;
  variant: 'v1' | 'v2';
  uploadedBy: string;
  notes: string;
}): Promise<ModelRevision> {
  const res = await fetch('/api/models/import-sample', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return handleJson<ModelRevision>(res);
}

export async function generateParametricModel(
  params:
    | ({ discipline: 'architectural' } & ArchModelGenParams)
    | ({ discipline: 'structural' } & StructModelGenParams),
): Promise<ModelRevision> {
  const res = await fetch('/api/models/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return handleJson<ModelRevision>(res);
}

export async function fetchCostRates(projectId: string): Promise<CostRateItem[]> {
  const res = await fetch(`/api/cost-rates/${projectId}`);
  return handleJson<CostRateItem[]>(res);
}

export async function saveCostRates(
  projectId: string,
  discipline: Discipline,
  rates: CostRateItem[],
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/cost-rates/${projectId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ discipline, rates }),
  });
  return handleJson<{ ok: boolean }>(res);
}

export async function publishToCoordination(revisionId: string): Promise<{ ok: boolean; snapshotId: string }> {
  const res = await fetch('/api/coordination/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revisionId }),
  });
  return handleJson<{ ok: boolean; snapshotId: string }>(res);
}

export async function fetchCoordinationState(): Promise<CoordinationStateResponse> {
  const res = await fetch('/api/coordination/state');
  return handleJson<CoordinationStateResponse>(res);
}

export async function runClashDetection(): Promise<{ clashes: CoordinationClash[] }> {
  const res = await fetch('/api/coordination/detect-clashes', { method: 'POST' });
  return handleJson<{ clashes: CoordinationClash[] }>(res);
}

export async function combineModelsAndDetectClashes(params?: {
  archRevisionId?: string;
  structRevisionId?: string;
}): Promise<{ clashes: CoordinationClash[] }> {
  const res = await fetch('/api/coordination/combine', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params || {}),
  });
  return handleJson<{ clashes: CoordinationClash[] }>(res);
}

export async function analyzeClashesWithAi(
  clashId?: string,
  force = false,
): Promise<{ analyzed: CoordinationClash[] }> {
  const res = await fetch('/api/coordination/analyze-clashes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(clashId ? { clashId, force } : { force }),
  });
  return handleJson<{ analyzed: CoordinationClash[] }>(res);
}

export async function updateClashReview(
  clashId: string,
  payload: { status: string; reviewedBy: string; reviewNotes: string },
): Promise<CoordinationClash> {
  const res = await fetch(`/api/clashes/${clashId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<CoordinationClash>(res);
}

export async function askAiAssistant(payload: {
  discipline: Discipline;
  projectId: string;
  revisionId?: string;
  question: string;
  selectedElementId?: string | null;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
}): Promise<{ answer: string }> {
  const res = await fetch('/api/ai/assistant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<{ answer: string }>(res);
}

export async function markNotificationRead(id: string): Promise<void> {
  await fetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
}
