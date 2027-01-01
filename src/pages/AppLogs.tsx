import { useDeferredValue, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, RotateCw } from 'lucide-react';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Page,
  PageHeader,
} from '../components/ui';
import { AppLogActions } from '../features/app-logs/AppLogActions';
import { AppLogList } from '../features/app-logs/AppLogList';
import { AppLogToolbar } from '../features/app-logs/AppLogToolbar';
import { useAppLogs } from '../features/app-logs/useAppLogs';
import { useVerboseLogging } from '../features/app-logs/useVerboseLogging';
import {
  filterEntries,
  levelOf,
  listSources,
} from '../features/app-logs/filter-entries';
import type { LogFilter } from '../features/app-logs/filter-entries';
import { useSupportActions } from '../features/settings/useSupportActions';
import { LOG_LEVELS } from '../lib/log-level';

const NO_FILTER: LogFilter = {
  levels: new Set(LOG_LEVELS),
  source: '',
  query: '',
};

/** Shoal's own log (main.log), as opposed to the logs of a pod. */
export function AppLogs() {
  const { rows, truncated, loaded, error, live, setLive, retry, reload } =
    useAppLogs();
  const { info, openLogsFolder, reportProblem } = useSupportActions();
  const { verbose, setVerbose } = useVerboseLogging();
  const [filter, setFilter] = useState(NO_FILTER);
  // Typing stays responsive with thousands of rows behind it.
  const deferred = useDeferredValue(filter);

  const { entries, counts } = useMemo(
    () => filterEntries(rows, deferred),
    [rows, deferred]
  );
  const sources = useMemo(() => listSources(rows), [rows]);
  // Entries of an earlier time with verbose logging on keep their filter.
  const hasDebug = useMemo(
    () => rows.some((row) => levelOf(row) === 'debug'),
    [rows]
  );

  const renderBody = () => {
    if (!loaded) return <LoadingState label="Reading the log…" />;
    if (rows.length === 0) {
      return error ? (
        <ErrorState
          title="Could not read the log"
          message={error}
          onRetry={retry}
        />
      ) : (
        <EmptyState title="The log is empty" compact />
      );
    }
    if (entries.length === 0) {
      return (
        <EmptyState
          title="No entries match"
          description="Change the filters to see the rest of the log."
          compact
        />
      );
    }
    return <AppLogList rows={entries} query={deferred.query} />;
  };

  return (
    <Page padding="none" className="app-logs">
      <PageHeader
        compact
        icon={
          <Link
            to="/settings"
            className="app-logs__back"
            aria-label="Back to Settings"
            title="Back to Settings"
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </Link>
        }
        tone="neutral"
        title="Application logs"
        subtitle="Can name your clusters: check before sharing."
        actions={
          <AppLogActions
            entries={entries}
            onOpenFolder={openLogsFolder}
            onReport={reportProblem}
            onDeleted={reload}
          />
        }
      >
        <AppLogToolbar
          filter={filter}
          onChange={setFilter}
          counts={counts}
          sources={sources}
          showDebug={verbose || hasDebug}
          live={live}
          onLiveChange={setLive}
        />
      </PageHeader>

      {verbose && (
        <div className="app-logs__notice" role="status">
          <span>
            Verbose logging is on until Shoal closes: the log also has each
            request Shoal makes.
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void setVerbose(false)}
          >
            Turn off
          </Button>
        </div>
      )}

      {error && rows.length > 0 && (
        <div className="app-logs__notice app-logs__notice--error" role="alert">
          <span>New entries are not being read: {error}</span>
          <Button
            size="sm"
            variant="secondary"
            icon={<RotateCw size={14} />}
            onClick={retry}
          >
            Retry
          </Button>
        </div>
      )}

      <div className="app-logs__body">{renderBody()}</div>

      <footer className="app-logs__footer">
        <span data-testid="app-logs-count">
          {entries.length.toLocaleString('en-US')} of{' '}
          {rows.length.toLocaleString('en-US')} entries
          {truncated && ' (the newest; the files have the rest)'}
        </span>
        <span>{info?.logsPath}</span>
      </footer>
    </Page>
  );
}
