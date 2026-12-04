import React, { useState } from 'react';
import { Bot, Send } from 'lucide-react';
import { askAiAssistant } from '../lib/api';
import type { BimElement, BimProject, Discipline, ModelRevision } from '../types/bim';

interface AiAssistantPanelProps {
  discipline: Discipline;
  project: BimProject | null;
  revision: ModelRevision | null;
  selectedElement: BimElement | null;
}

interface ChatMsg {
  role: 'user' | 'assistant';
  text: string;
}

export const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({
  discipline,
  project,
  revision,
  selectedElement,
}) => {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const suggestions =
    discipline === 'architectural'
      ? [
          'How many floors are in this building?',
          'What is the total floor area?',
          'Show all rooms on Level 2 - Gallery',
          'List all doors and windows',
          selectedElement
            ? `Explain the selected architectural element (${selectedElement.tag})`
            : 'What are the properties of the central spine partition?',
          'Identify architectural coordination issues',
        ]
      : [
          'How many beams are in this model?',
          'List the columns on Level 1 - Ground Frame',
          'Show structural elements with missing properties',
          selectedElement
            ? `Explain this structural element (${selectedElement.tag})`
            : 'What are the properties of beam STR-B-204?',
          'Summarise the structural model',
          'Explain the detected coordination clashes',
        ];

  const sendQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || !project || loading) return;

    const nextHistory = [...messages, { role: 'user' as const, text: trimmed }];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);
    setError(null);

    try {
      const res = await askAiAssistant({
        discipline,
        projectId: project.id,
        revisionId: revision?.id,
        question: trimmed,
        selectedElementId: selectedElement?.id || null,
        history: messages,
      });
      setMessages([...nextHistory, { role: 'assistant', text: res.answer }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to query AI assistant.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col h-[640px]">
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60">
        <div className="flex items-center gap-2">
          <Bot className="w-4 h-4 text-slate-700" />
          <h3 className="font-display text-sm font-semibold text-slate-900">
            {discipline === 'architectural'
              ? 'AI Architectural BIM Assistant'
              : 'AI Structural Engineering Assistant'}
          </h3>
        </div>
        <div className="text-xs text-slate-500">
          <span>{project?.name || 'No project'}</span>
          {revision && (
            <>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span className="font-mono">
                v{revision.version} ({revision.elementCount} elements)
              </span>
            </>
          )}
          {selectedElement && (
            <>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span className="font-mono text-slate-800">Selected: {selectedElement.tag}</span>
            </>
          )}
        </div>
      </div>

      {/* Quick Prompts */}
      <div className="px-5 py-3 border-b border-slate-100 flex flex-wrap gap-1.5">
        {suggestions.map((s) => (
          <button
            key={s}
            type="button"
            disabled={loading || !project}
            onClick={() => sendQuestion(s)}
            className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
          >
            {s}
          </button>
        ))}
      </div>

      {/* Chat Transcript */}
      <div className="flex-1 overflow-y-auto p-5 space-y-4 text-sm">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto">
            <p className="font-display font-semibold text-slate-800">
              Grounded in Actual IFC Model Data
            </p>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Ask questions about storeys, element counts, room/beam schedules, selected element properties, missing IFC attributes, or detected Model Coordination clashes. No model values are invented.
            </p>
          </div>
        ) : (
          messages.map((m, idx) => (
            <div
              key={idx}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[82%] rounded-xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-50 border border-slate-200 text-slate-800'
                }`}
              >
                {m.text}
              </div>
            </div>
          ))
        )}

        {loading && (
          <div className="text-xs text-slate-500">
            Querying extracted IFC elements and coordination records...
          </div>
        )}
        {error && (
          <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 text-xs text-red-800">
            {error}
          </div>
        )}
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendQuestion(input);
        }}
        className="p-3 border-t border-slate-200 flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            discipline === 'architectural'
              ? 'Ask about floors, room areas, doors, windows, or selected element...'
              : 'Ask about beams, columns, missing properties, or coordination clashes...'
          }
          className="flex-1 border border-slate-300 rounded-lg px-3.5 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
        />
        <button
          type="submit"
          disabled={loading || !input.trim() || !project}
          className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
          <span>Ask</span>
        </button>
      </form>
    </div>
  );
};
