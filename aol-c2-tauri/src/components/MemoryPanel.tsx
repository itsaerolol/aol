import { forwardRef, useImperativeHandle, useState } from "react";
import { MemoryResult } from "../types";
import { useAPI } from "../hooks/useAPI";

export interface MemoryPanelHandle {
  refresh: () => void;
}

function parseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function priorityColor(p: MemoryResult["priority"]) {
  if (p === "HIGH") return "text-red-400 border-red-900";
  if (p === "MEDIUM") return "text-yellow-400 border-yellow-900";
  return "text-green-400 border-green-900";
}

function ScoreBar({ score }: { score: number | null }) {
  const pct = score != null ? Math.round(score * 100) : 0;
  return (
    <div
      className="w-9 h-1.5 rounded-sm"
      style={{
        background: `linear-gradient(to right, #6366f1 ${pct}%, #1a1a1a ${pct}%)`,
      }}
      title={`${pct}% relevance`}
    />
  );
}

function MemoryCard({ result }: { result: MemoryResult }) {
  const tags = parseTags(result.tags);
  const ts = result.timestamp
    ? new Date(result.timestamp).toLocaleString()
    : "—";

  return (
    <div className="border border-c2-border rounded-sm bg-c2-panel p-3 flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span
          className={`font-mono text-[10px] border px-1.5 py-0.5 rounded-sm ${priorityColor(result.priority)}`}
        >
          {result.priority}
        </span>
        <div className="flex items-center gap-2">
          <ScoreBar score={result.score} />
          <span className="font-mono text-[10px] text-gray-600">{ts}</span>
        </div>
      </div>
      <p className="font-mono text-xs text-gray-300 leading-5">{result.summary}</p>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-0.5">
          {tags.map((tag) => (
            <span
              key={tag}
              className="font-mono text-[9px] bg-gray-900 border border-gray-800 text-gray-500 px-1.5 py-0.5 rounded-sm"
            >
              {tag}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export const MemoryPanel = forwardRef<MemoryPanelHandle>((_props, ref) => {
  const api = useAPI();
  const [query, setQuery] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [results, setResults] = useState<MemoryResult[]>([]);
  const [loading, setLoading] = useState(false);

  const search = async () => {
    if (!query.trim()) return;
    setLoading(true);
    try {
      setResults(await api.searchMemory(query, tagFilter || undefined));
    } finally {
      setLoading(false);
    }
  };

  const recent = async () => {
    setLoading(true);
    try {
      setResults(await api.recentMemory(tagFilter || undefined));
    } finally {
      setLoading(false);
    }
  };

  // Exposed to parent so App.tsx can trigger refresh on memory-updated event
  useImperativeHandle(ref, () => ({ refresh: recent }));

  return (
    <div className="border border-c2-border rounded-sm overflow-hidden">
      <div className="border-t-2 border-[#2d1f4a] bg-c2-panel px-3 py-1.5">
        <span className="font-mono text-xs tracking-widest text-gray-400 uppercase">
          Memory Intelligence
        </span>
      </div>

      <div className="bg-c2-bg p-3 flex flex-col gap-3">
        {/* Search controls */}
        <div className="flex gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && search()}
            placeholder="semantic query…"
            className="input-c2 flex-1"
          />
          <input
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            placeholder="tag filter"
            className="input-c2 w-28"
          />
          <button onClick={search} disabled={loading} className="btn-c2">
            Search
          </button>
          <button onClick={recent} disabled={loading} className="btn-c2">
            Recent
          </button>
        </div>

        {/* Results */}
        <div className="flex flex-col gap-2 max-h-72 overflow-y-auto">
          {loading && (
            <div className="font-mono text-xs text-gray-600 py-2">loading…</div>
          )}
          {!loading && results.length === 0 && (
            <div className="font-mono text-xs text-gray-700 py-2">
              — search or load recent memories —
            </div>
          )}
          {results.map((r, i) => (
            <MemoryCard key={i} result={r} />
          ))}
        </div>
      </div>
    </div>
  );
});

MemoryPanel.displayName = "MemoryPanel";
