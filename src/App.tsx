import { useState } from 'react';
import type { WorkspaceMode } from './types/bim';
import { ArchitecturalWorkspace, type ArchTab } from './workspaces/ArchitecturalWorkspace';
import { StructuralWorkspace, type StructTab } from './workspaces/StructuralWorkspace';
import { CoordinationWorkspace } from './workspaces/CoordinationWorkspace';

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceMode>('architectural');
  const [archTab, setArchTab] = useState<ArchTab>('dashboard');
  const [structTab, setStructTab] = useState<StructTab>('dashboard');

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 font-sans">
      {/* Strict 3-Zone Top Bar: Wordmark — 3 Workspace Links — 1 Primary Action */}
      <header className="h-[57px] shrink-0 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="w-2.5 h-2.5 rounded-xs bg-slate-900 inline-block" />
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            StrataBIM
          </span>
        </div>

        <nav className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => setWorkspace('architectural')}
            className={`text-xs font-medium py-1 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              workspace === 'architectural'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Architectural BIM
          </button>
          <button
            type="button"
            onClick={() => setWorkspace('structural')}
            className={`text-xs font-medium py-1 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              workspace === 'structural'
                ? 'border-amber-600 text-amber-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Structural BIM
          </button>
          <button
            type="button"
            onClick={() => setWorkspace('coordination')}
            className={`text-xs font-medium py-1 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              workspace === 'coordination'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Model Coordination
          </button>
        </nav>

        <div className="shrink-0">
          {workspace === 'architectural' && (
            <button
              type="button"
              onClick={() => setArchTab('upload')}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap cursor-pointer"
            >
              Upload Arch IFC
            </button>
          )}
          {workspace === 'structural' && (
            <button
              type="button"
              onClick={() => setStructTab('upload')}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap cursor-pointer"
            >
              Upload Struct IFC
            </button>
          )}
          {workspace === 'coordination' && (
            <button
              type="button"
              onClick={() => {
                setWorkspace('structural');
                setStructTab('clashes');
              }}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap cursor-pointer"
            >
              Structural Clash Queue
            </button>
          )}
        </div>
      </header>

      {workspace === 'architectural' && (
        <ArchitecturalWorkspace
          activeTab={archTab}
          onChangeTab={setArchTab}
          onNavigateCoordination={() => setWorkspace('coordination')}
        />
      )}

      {workspace === 'structural' && (
        <StructuralWorkspace
          activeTab={structTab}
          onChangeTab={setStructTab}
          onNavigateCoordination={() => setWorkspace('coordination')}
        />
      )}

      {workspace === 'coordination' && (
        <CoordinationWorkspace
          onOpenArchitectural={() => setWorkspace('architectural')}
          onOpenStructural={() => setWorkspace('structural')}
          onOpenStructuralClashes={() => {
            setWorkspace('structural');
            setStructTab('clashes');
          }}
        />
      )}
    </div>
  );
}
