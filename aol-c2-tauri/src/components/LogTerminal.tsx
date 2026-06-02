import { useLayoutEffect, useRef, useState } from "react";

interface Props {
  label: string;
  entries: string[];
  accentClass: string; // Tailwind border-top color class e.g. "border-green-900"
  entryClass: string;  // CSS class applied to each entry e.g. "entry-sp"
  defaultOpen?: boolean;
}

export function LogTerminal({
  label,
  entries,
  accentClass,
  entryClass,
  defaultOpen = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const [prevCount, setPrevCount] = useState(entries.length);
  const [newCount, setNewCount] = useState(0);

  const boxRef = useRef<HTMLDivElement>(null);
  const atTopRef = useRef(true);

  // Track new entries while collapsed
  useEffect(() => {
    if (!open) {
      setNewCount((n) => n + Math.max(0, entries.length - prevCount));
    }
    setPrevCount(entries.length);
  }, [entries.length, open, prevCount]);

  // Scroll pin: keep newest-at-top if user was already at top
  useLayoutEffect(() => {
    if (open && boxRef.current && atTopRef.current) {
      boxRef.current.scrollTop = 0;
    }
  }, [entries, open]);

  const handleScroll = () => {
    if (boxRef.current) {
      atTopRef.current = boxRef.current.scrollTop <= 4;
    }
  };

  const toggle = () => {
    setOpen((o) => {
      if (!o) setNewCount(0); // clear badge on open
      return !o;
    });
  };

  const reversed = entries.slice().reverse();

  return (
    <div className="border border-c2-border rounded-sm overflow-hidden">
      {/* Header */}
      <button
        onClick={toggle}
        className={`w-full flex items-center justify-between px-3 py-1.5 text-left border-t-2 ${accentClass} bg-c2-panel hover:bg-[#111] transition-colors`}
      >
        <span className="font-mono text-xs tracking-widest text-gray-400 uppercase">
          {label}
        </span>
        <span className="flex items-center gap-2">
          {!open && newCount > 0 && (
            <span className="text-[10px] bg-gray-700 text-gray-300 px-1.5 py-0.5 rounded-sm font-mono">
              +{newCount}
            </span>
          )}
          <span className="text-gray-600 text-xs">{open ? "▲" : "▼"}</span>
        </span>
      </button>

      {/* Log body */}
      {open && (
        <div
          ref={boxRef}
          onScroll={handleScroll}
          className="h-40 overflow-y-auto bg-c2-bg px-2 py-1"
        >
          {reversed.length === 0 ? (
            <div className="text-gray-700 text-xs font-mono py-1">— no entries —</div>
          ) : (
            reversed.map((line, i) => (
              <div
                key={i}
                className={`font-mono text-[11px] leading-5 whitespace-pre-wrap break-all ${entryClass} ${
                  i < 5 ? "opacity-100" : "opacity-60"
                }`}
              >
                {line}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
