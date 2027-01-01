import { Radio } from 'lucide-react';
import { SearchInput, Select, Toolbar } from '../../components/ui';
import { cn } from '../../lib/utils';
import { LOG_LEVELS, type LogLevel } from '../../lib/log-level';
import type { LogFilter } from './filter-entries';

const LEVEL_LABEL: Record<LogLevel, string> = {
  error: 'Errors',
  warn: 'Warnings',
  info: 'Info',
  debug: 'Debug',
};

interface AppLogToolbarProps {
  filter: LogFilter;
  onChange: (filter: LogFilter) => void;
  counts: Record<LogLevel, number>;
  sources: string[];
  /** Without verbose logging there is nothing for a Debug filter to do. */
  showDebug: boolean;
  live: boolean;
  onLiveChange: (live: boolean) => void;
}

/** Level, source and text filters of the Application logs page, and Live. */
export function AppLogToolbar({
  filter,
  onChange,
  counts,
  sources,
  showDebug,
  live,
  onLiveChange,
}: AppLogToolbarProps) {
  const { levels, source, query } = filter;
  // The chosen source stays listed when its last entry is dropped.
  const listed =
    source && !sources.includes(source) ? [source, ...sources] : sources;

  const toggleLevel = (level: LogLevel) => {
    const next = new Set(levels);
    if (!next.delete(level)) next.add(level);
    onChange({ ...filter, levels: next });
  };

  return (
    <Toolbar
      className="app-logs__toolbar"
      end={
        <button
          type="button"
          className={cn('app-logs__chip', 'app-logs__chip--live')}
          aria-pressed={live}
          title="Show new entries as they are written"
          onClick={() => onLiveChange(!live)}
        >
          <Radio size={14} aria-hidden="true" />
          Live
        </button>
      }
    >
      {LOG_LEVELS.filter((level) => level !== 'debug' || showDebug).map(
        (level) => (
          <button
            key={level}
            type="button"
            className={cn('app-logs__chip', `app-logs__chip--${level}`)}
            aria-pressed={levels.has(level)}
            onClick={() => toggleLevel(level)}
          >
            {LEVEL_LABEL[level]}{' '}
            <span className="app-logs__chip-count">
              {counts[level].toLocaleString('en-US')}
            </span>
          </button>
        )
      )}
      <Select
        ariaLabel="Source"
        value={source}
        onChange={(value) => onChange({ ...filter, source: value })}
        options={[
          { value: '', label: 'All sources' },
          ...listed.map((name) => ({ value: name, label: name })),
        ]}
        className="app-logs__select"
      />
      <SearchInput
        value={query}
        onChange={(value) => onChange({ ...filter, query: value })}
        onClear={() => onChange({ ...filter, query: '' })}
        placeholder="Filter entries…"
        ariaLabel="Filter entries"
      />
    </Toolbar>
  );
}
