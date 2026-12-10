import { useCallback, useEffect, useRef, useState } from "react";

/** One reversible step. Both directions may call the API; they run only after the step succeeded. */
export type HistoryEntry = {
  label: string;
  undo: () => Promise<void> | void;
  redo: () => Promise<void> | void;
};

type Stacks = { past: HistoryEntry[]; future: HistoryEntry[] };
type AllStacks = Record<string, Stacks>;

const MAX_ENTRIES = 100;
const EMPTY: Stacks = { past: [], future: [] };

/**
 * In-memory undo/redo history, kept separately per scope (the selected tree). Lives only as
 * long as the page: nothing is persisted or shared between browsers.
 */
export function useUndoHistory(scope: string | null) {
  const [stacks, setStacks] = useState<AllStacks>({});
  const [busy, setBusy] = useState(false);
  // Mirrors used inside callbacks, so `record` stays stable and always sees the latest state.
  const stacksRef = useRef<AllStacks>({});
  const scopeRef = useRef(scope);
  const busyRef = useRef(false);

  useEffect(() => {
    scopeRef.current = scope;
  }, [scope]);

  const update = useCallback((key: string, next: Stacks) => {
    stacksRef.current = { ...stacksRef.current, [key]: next };
    setStacks(stacksRef.current);
  }, []);

  /** Records a step that has just been done. Clears anything that could be redone. */
  const record = useCallback((entry: HistoryEntry) => {
    const key = scopeRef.current;
    if (!key || busyRef.current) return;
    const past = [...(stacksRef.current[key]?.past ?? []), entry].slice(-MAX_ENTRIES);
    update(key, { past, future: [] });
  }, [update]);

  const step = useCallback(async (direction: "undo" | "redo") => {
    const key = scopeRef.current;
    if (!key || busyRef.current) return;
    const { past, future } = stacksRef.current[key] ?? EMPTY;
    const source = direction === "undo" ? past : future;
    const entry = source[source.length - 1];
    if (!entry) return;

    busyRef.current = true;
    setBusy(true);
    try {
      await entry[direction]();
      // Only move the step once it fully succeeded; on failure it stays where it was.
      update(key, direction === "undo"
        ? { past: past.slice(0, -1), future: [...future, entry] }
        : { past: [...past, entry], future: future.slice(0, -1) });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [update]);

  const undo = useCallback(() => step("undo"), [step]);
  const redo = useCallback(() => step("redo"), [step]);

  const current = (scope && stacks[scope]) || EMPTY;
  return {
    record,
    undo,
    redo,
    busy,
    undoLabel: current.past[current.past.length - 1]?.label ?? null,
    redoLabel: current.future[current.future.length - 1]?.label ?? null,
  };
}
