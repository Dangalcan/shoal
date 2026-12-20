import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/utils';
import { levelOf, matchesOnlyDetails } from './filter-entries';
import type { AppLogRow } from './useAppLogs';

/** Distance from the bottom (px) that still counts as "at the bottom". */
const BOTTOM_SLACK_PX = 24;

const DAY = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full' });

// The file's times are "2026-12-20 14:18:16.881".
const dayOf = (row?: AppLogRow): string | undefined => row?.time.slice(0, 10);
const clockOf = (row: AppLogRow): string => row.time.slice(11);

interface LogRowProps {
  row: AppLogRow;
  expanded: boolean;
  onToggle: (id: number) => void;
}

const LogRow = memo(function LogRow({ row, expanded, onToggle }: LogRowProps) {
  const level = levelOf(row);
  const toggleLabel = expanded ? 'Hide details' : 'Show details';
  return (
    <div
      className={cn('app-logs__entry', `app-logs__entry--${level}`)}
      data-testid="app-log-entry"
    >
      <span className="app-logs__time" title={row.time}>
        {clockOf(row)}
      </span>
      <span className="app-logs__level">{level}</span>
      <span className="app-logs__source">{row.source}</span>
      <div className="app-logs__text">
        {row.message}
        {row.details && expanded && (
          <pre className="app-logs__details">{row.details}</pre>
        )}
      </div>
      {row.details && (
        <button
          type="button"
          className="app-logs__toggle"
          aria-expanded={expanded}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={() => onToggle(row.id)}
        >
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
});

interface AppLogListProps {
  rows: AppLogRow[];
  /** A row whose hidden lines are the only match starts expanded. */
  query: string;
}

/**
 * The log, oldest entry first. It stays at the newest one until the user
 * scrolls up or opens an entry. Rows out of view are not laid out
 * (`content-visibility` in AppLogs.scss), which keeps thousands of them cheap.
 */
export function AppLogList({ rows, query }: AppLogListProps) {
  const [toggled, setToggled] = useState<ReadonlySet<number>>(new Set());
  const [pinned, setPinned] = useState(true);
  const pinnedRef = useRef(true);
  const lastTopRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLUListElement>(null);

  const pin = useCallback((value: boolean) => {
    pinnedRef.current = value;
    setPinned(value);
  }, []);

  const scrollToEnd = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  // New rows change the height, and so does a row that is laid out for the
  // first time as it comes into view: both have to keep the end in sight.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (pinnedRef.current) scrollToEnd();
    });
    observer.observe(contentRef.current!);
    return () => observer.disconnect();
  }, [scrollToEnd]);

  const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    // Only moving up is the user leaving the end: content that grows below
    // also puts the end out of reach for a moment.
    if (scrollHeight - scrollTop - clientHeight <= BOTTOM_SLACK_PX) pin(true);
    else if (scrollTop < lastTopRef.current) pin(false);
    lastTopRef.current = scrollTop;
  };

  const toggle = useCallback(
    (id: number) => {
      // Opening an entry is reading it: new ones must not push it away.
      pin(false);
      setToggled((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      });
    },
    [pin]
  );

  return (
    <div className="app-logs__viewport">
      <div
        ref={scrollRef}
        className="app-logs__scroll"
        onScroll={handleScroll}
        role="region"
        aria-label="Log entries"
        tabIndex={0}
      >
        <ul ref={contentRef} className="app-logs__list">
          {rows.map((row, i) => (
            <li key={row.id} className="app-logs__item">
              {dayOf(rows[i - 1]) !== dayOf(row) && (
                <div className="app-logs__day">
                  {DAY.format(new Date(`${dayOf(row)}T00:00:00`))}
                </div>
              )}
              <LogRow
                row={row}
                expanded={
                  toggled.has(row.id) !== matchesOnlyDetails(row, query)
                }
                onToggle={toggle}
              />
            </li>
          ))}
        </ul>
      </div>
      {!pinned && (
        <button
          type="button"
          className="app-logs__jump"
          onClick={() => {
            pin(true);
            scrollToEnd();
          }}
        >
          <ArrowDownToLine size={14} aria-hidden="true" />
          Jump to latest
        </button>
      )}
    </div>
  );
}
