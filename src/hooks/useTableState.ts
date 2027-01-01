import { useState, useEffect } from 'react';
import { useLocalStorage } from './useLocalStorage';

import type { SortConfig } from '../lib/sorting/types';

/** A column is never narrower than this, by mouse or keyboard... */
export const MIN_COLUMN_WIDTH = 50;
/** ...nor wider. Both bound the resize handles' `aria-value*` too. */
export const MAX_COLUMN_WIDTH = 1000;

export function clampColumnWidth(width: number): number {
  return Math.min(
    MAX_COLUMN_WIDTH,
    Math.max(MIN_COLUMN_WIDTH, Math.round(width))
  );
}

interface TableStateResult {
  sortConfig: SortConfig | null;
  handleSort: (key: string) => void;
  columnWidths: Record<string, number>;
  handleResize: (columnId: string, width: number) => void;
  getColumnWidth: (id: string, defWidth: number) => number;
  visibleColumns: string[];
  handleColumnToggle: (columnId: string) => void;
  resizingId: string | null;
  onResizeStart: (
    e: React.MouseEvent,
    id: string,
    currentWidth: number
  ) => void;
}

export function useTableState(
  defaultVisibleColumns: string[] = []
): TableStateResult {
  // Sorting State
  const [sortConfig, setSortConfig] = useState<SortConfig | null>(null);

  const handleSort = (key: string) => {
    setSortConfig((prev) => {
      if (prev?.key === key) {
        return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
      }
      return { key, direction: 'asc' };
    });
  };

  // Column Widths State (persisted in localStorage)
  const [columnWidths, setColumnWidths] = useLocalStorage<
    Record<string, number>
  >('tableColumnWidths', {});
  // The ones of 0.10.0 and before, where a column was never narrower than its
  // longest text. To make one narrow did nothing that could be seen, so of these
  // only the ones that make a column wider count.
  const [oldWidths] = useLocalStorage<Record<string, number>>(
    'columnWidths',
    {}
  );

  // Every resize, dragged or keyed, lands here, so the bounds apply once.
  const handleResize = (columnId: string, width: number) => {
    const clamped = clampColumnWidth(width);
    setColumnWidths((prev) => ({ ...prev, [columnId]: clamped }));
  };

  const getColumnWidth = (id: string, defWidth: number) => {
    return columnWidths[id] || Math.max(oldWidths[id] || 0, defWidth);
  };

  // Visible Columns State: the user's toggles, null while the defaults
  // apply. The defaults belong to the active tab (one constant list per
  // resource kind), so a tab switch shows that tab's defaults again and the
  // toggles are dropped, during render (React's "adjust state when a prop
  // changes" pattern). A tab without defaults keeps whatever was visible.
  const base = defaultVisibleColumns.length > 0 ? defaultVisibleColumns : null;
  const [columns, setColumns] = useState<string[] | null>(null);
  const [seenBase, setSeenBase] = useState(base);
  if (base !== null && seenBase !== base) {
    setSeenBase(base);
    setColumns(null);
  }
  const visibleColumns = columns ?? defaultVisibleColumns;

  const handleColumnToggle = (columnId: string) => {
    setColumns((prev) => {
      const current = prev ?? defaultVisibleColumns;
      if (current.includes(columnId)) {
        // Don't allow hiding the last column
        if (current.length <= 1) return prev;
        return current.filter((id) => id !== columnId);
      }
      return [...current, columnId];
    });
  };

  // Resizing Active State
  const [resizing, setResizing] = useState<{
    id: string;
    startX: number;
    startWidth: number;
  } | null>(null);

  const onResizeStart = (
    e: React.MouseEvent,
    id: string,
    currentWidth: number
  ) => {
    e.preventDefault();
    setResizing({ id, startX: e.clientX, startWidth: currentWidth });
  };

  useEffect(() => {
    if (!resizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      const delta = e.clientX - resizing.startX;
      handleResize(resizing.id, resizing.startWidth + delta);
    };

    const handleMouseUp = () => {
      setResizing(null);
      // Over the header, the browser makes a click out of the end of the drag,
      // right after this, and the table would sort.
      const ignore = (click: MouseEvent) => click.stopPropagation();
      window.addEventListener('click', ignore, { capture: true });
      setTimeout(() => window.removeEventListener('click', ignore, true));
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [resizing]);

  return {
    sortConfig,
    handleSort,
    columnWidths,
    handleResize,
    getColumnWidth,
    visibleColumns,
    handleColumnToggle,
    resizingId: resizing?.id || null,
    onResizeStart,
  };
}
