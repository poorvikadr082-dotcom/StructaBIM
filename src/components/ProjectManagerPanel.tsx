import React, { useEffect, useState } from 'react';
import { History, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  createProject,
  deleteProject,
  fetchProjectHistory,
  updateProject,
} from '../lib/api';
import { getAllCurrencies, getPopularCurrencies } from '../lib/currencies';
import type { BimProject, Discipline, MeasurementUnit, ProjectHistoryItem } from '../types/bim';

interface ProjectManagerPanelProps {
  discipline: Discipline;
  projects: BimProject[];
  selectedProjectId: string;
  onSelectProject: (id: string) => void;
  onRefresh: () => Promise<void>;
}

export const ProjectManagerPanel: React.FC<ProjectManagerPanelProps> = ({
  discipline,
  projects,
  selectedProjectId,
  onSelectProject,
  onRefresh,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState<boolean>(false);
  const [history, setHistory] = useState<ProjectHistoryItem[]>([]);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [buildingType, setBuildingType] = useState(
    discipline === 'architectural' ? 'Commercial & Cultural' : 'Composite Steel & RC Frame',
  );
  const [floors, setFloors] = useState(3);
  const [width, setWidth] = useState(16);
  const [length, setLength] = useState(24);
  const [height, setHeight] = useState(11.2);
  const [units, setUnits] = useState<MeasurementUnit>('meters');
  const [currency, setCurrency] = useState<string>('USD');
  const [status, setStatus] = useState<'active' | 'completed' | 'archived'>('active');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const popularCurrencies = getPopularCurrencies();
  const allCurrencies = getAllCurrencies();

  useEffect(() => {
    if (!selectedProjectId) {
      setHistory([]);
      return;
    }
    fetchProjectHistory(selectedProjectId).then(setHistory).catch(() => setHistory([]));
  }, [selectedProjectId, projects]);

  const startCreate = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setLocation('');
    setBuildingType(
      discipline === 'architectural' ? 'Civic & Cultural Assembly' : 'Reinforced Concrete Frame',
    );
    setFloors(3);
    setWidth(18);
    setLength(28);
    setHeight(11);
    setUnits('meters');
    setCurrency('USD');
    setStatus('active');
    setError(null);
    setShowForm(true);
  };

  const startEdit = (p: BimProject) => {
    setEditingId(p.id);
    setName(p.name);
    setDescription(p.description);
    setLocation(p.location);
    setBuildingType(p.buildingType);
    setFloors(p.floors);
    setWidth(p.width);
    setLength(p.length);
    setHeight(p.height);
    setUnits(p.units);
    setCurrency(p.currency || 'USD');
    setStatus(p.status);
    setError(null);
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Project name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await updateProject(editingId, {
          name,
          description,
          location,
          buildingType,
          floors,
          width,
          length,
          height,
          units,
          currency,
          status,
        });
      } else {
        const res = await createProject({
          discipline,
          name,
          description,
          location,
          buildingType,
          floors,
          width,
          length,
          height,
          units,
          currency,
          status,
        });
        onSelectProject(res.id);
      }
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save project.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p: BimProject) => {
    if (projects.length <= 1) {
      setError('Keep at least one active project or create a new project before deleting this one.');
      return;
    }
    await deleteProject(p.id);
    if (selectedProjectId === p.id) {
      const remaining = projects.find((x) => x.id !== p.id);
      if (remaining) onSelectProject(remaining.id);
    }
    await onRefresh();
  };

  const accentBtn =
    discipline === 'architectural'
      ? 'bg-blue-600 hover:bg-blue-700 text-white'
      : 'bg-amber-700 hover:bg-amber-800 text-white';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            {discipline === 'architectural' ? 'Architectural Project Management' : 'Structural Project Management'}
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Create, configure building parameters, set measurement units, and inspect project audit history.
          </p>
        </div>
        <button
          type="button"
          onClick={startCreate}
          className={`px-4 py-2 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${accentBtn}`}
        >
          <Plus className="w-4 h-4" />
          <span>Create New Project</span>
        </button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="font-display text-base font-semibold text-slate-900">
              {editingId ? 'Edit Project Specification' : 'New Project Specification'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Project Name</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Harborview Cultural Center"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-slate-900"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Building Location</span>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="City, District"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-slate-900"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">
                {discipline === 'architectural' ? 'Building Type' : 'Structural System Type'}
              </span>
              <input
                type="text"
                value={buildingType}
                onChange={(e) => setBuildingType(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-slate-900"
              />
            </label>

            <label className="block space-y-1 md:col-span-2 lg:col-span-3">
              <span className="font-medium text-slate-700">Description</span>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Scope, architectural program or structural framing strategy"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:border-slate-900"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Number of Floors</span>
              <input
                type="number"
                min={1}
                max={200}
                value={floors}
                onChange={(e) => setFloors(Number(e.target.value))}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-900"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Measurement Units</span>
              <select
                value={units}
                onChange={(e) => setUnits(e.target.value as MeasurementUnit)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 bg-white"
              >
                <option value="meters">Meters (m)</option>
                <option value="millimeters">Millimeters (mm)</option>
                <option value="feet">Feet (ft)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Cost Currency</span>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 bg-white"
              >
                <optgroup label="Popular Currencies">
                  {popularCurrencies.map((c) => (
                    <option key={`pop-${c.code}`} value={c.code}>
                      {c.code} ({c.symbol}) — {c.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="All World Currencies">
                  {allCurrencies.map((c) => (
                    <option key={`all-${c.code}`} value={c.code}>
                      {c.code} ({c.symbol}) — {c.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Project Status</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'active' | 'completed' | 'archived')}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 bg-white"
              >
                <option value="active">Active</option>
                <option value="completed">Completed</option>
                <option value="archived">Archived</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Footprint Width ({units})</span>
              <input
                type="number"
                step="0.1"
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-900"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Footprint Length ({units})</span>
              <input
                type="number"
                step="0.1"
                value={length}
                onChange={(e) => setLength(Number(e.target.value))}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-900"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Building Height ({units})</span>
              <input
                type="number"
                step="0.1"
                value={height}
                onChange={(e) => setHeight(Number(e.target.value))}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-900"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="submit"
              disabled={saving}
              className={`px-4 py-2 text-xs font-medium rounded-lg cursor-pointer ${accentBtn}`}
            >
              {saving ? 'Saving...' : 'Save Project Information'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Projects Table */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Registered Projects ({projects.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {projects.map((p) => {
              const isSelected = p.id === selectedProjectId;
              return (
                <div
                  key={p.id}
                  className={`p-4 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/60'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectProject(p.id)}
                        className="font-display text-sm font-semibold text-slate-900 hover:underline text-left cursor-pointer"
                      >
                        {p.name}
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 mt-1">
                      <span className="capitalize font-medium text-slate-700">{p.status}</span>
                      <span aria-hidden="true">·</span>
                      <span>{p.location || 'Location unset'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{p.buildingType}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {p.floors} floors · {p.width}×{p.length}×{p.height} {p.units} · {p.currency || 'USD'}
                      </span>
                    </div>
                    {p.description && (
                      <p className="text-xs text-slate-600 mt-1.5 line-clamp-2">{p.description}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectProject(p.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap ${
                        isSelected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isSelected ? 'Active Workspace' : 'Open'}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(p)}
                      aria-label={`Edit ${p.name}`}
                      className="p-1.5 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-md cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(p)}
                      aria-label={`Delete ${p.name}`}
                      className="p-1.5 text-slate-500 hover:text-red-600 border border-slate-200 rounded-md cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Project History */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            <h3 className="font-display text-sm font-semibold text-slate-900">Project History</h3>
          </div>
          <div className="p-4 space-y-3 overflow-y-auto max-h-[460px] text-xs">
            {history.length === 0 ? (
              <p className="text-slate-500">Select a project to view its history log.</p>
            ) : (
              history.map((h) => (
                <div key={h.id} className="pb-3 border-b border-slate-100 last:border-0">
                  <div className="font-medium text-slate-900">{h.action}</div>
                  <div className="text-slate-600 mt-0.5">{h.details}</div>
                  <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                    {h.actor} · {new Date(h.createdAt).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
