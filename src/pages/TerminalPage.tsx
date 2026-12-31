import { useEffect, useState } from 'react';
import { Terminal as TerminalIcon, Plus, ChevronDown } from 'lucide-react';
import { Terminal } from '../components/Terminal';
import {
  Badge,
  Button,
  ErrorState,
  LoadingState,
  PageHeader,
} from '../components/ui';
import type { LocalShellInfo } from '../types';
import { handleError } from '../lib/error-handler';
import { useApi } from '../services/api-context';
import { useTerminalSession } from '../features/terminal/useTerminalSession';

export function TerminalPage() {
  const api = useApi();
  const [sessionKey, setSessionKey] = useState(0);
  const [shells, setShells] = useState<LocalShellInfo[]>([]);
  const [defaultShell, setDefaultShell] = useState<string>('');
  // null = backend default; set only by explicit user selection
  const [shell, setShell] = useState<string | null>(null);

  useEffect(() => {
    api
      .terminalShells()
      .then((result) => {
        if (result.success && result.data) {
          setShells(result.data.shells);
          setDefaultShell(result.data.defaultShell);
        }
      })
      .catch((err) => handleError(err, 'Failed to list the shells'));
  }, [api]);

  // A new shell choice or "New Terminal" replaces the session; the previous
  // one is killed by the hook. `transport` says whether the shell runs in a
  // pseudo-terminal (it echoes and edits the line itself) or on pipes (the
  // terminal echoes locally).
  const { sessionId, shellFamily, transport, windowsPty, loading, error } =
    useTerminalSession(
      { kind: 'local', shell: shell ?? undefined },
      sessionKey
    );

  const handleNewTerminal = () => {
    setSessionKey((k) => k + 1);
  };

  const activeShellId = shell ?? defaultShell;
  const activeShell = shells.find((s) => s.id === activeShellId);

  return (
    <div className="terminal-page">
      <PageHeader
        compact
        icon={<TerminalIcon size={18} />}
        title={
          <>
            <span className="terminal-page__title-text">Terminal</span>
            {sessionId && !loading && (
              <Badge className="terminal-page__session-badge">
                {activeShell?.label ?? 'Shell'}
              </Badge>
            )}
          </>
        }
        actions={
          <>
            {shells.length > 0 && (
              <div className="terminal-page__shell-picker">
                <select
                  value={activeShellId}
                  onChange={(e) => setShell(e.target.value)}
                  className="terminal-page__shell-select"
                  aria-label="Shell type"
                  title="Select shell type"
                >
                  {shells.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={14}
                  className="terminal-page__shell-chevron"
                  aria-hidden
                />
              </div>
            )}
            <Button
              variant="secondary"
              onClick={handleNewTerminal}
              title="New Terminal"
            >
              <Plus size={14} />
              New Terminal
            </Button>
          </>
        }
      />

      <div className="terminal-page__body">
        {loading && <LoadingState label="Starting terminal..." />}
        {error && !loading && (
          <ErrorState
            className="page-error"
            title="The terminal could not be started"
            message={error}
            onRetry={handleNewTerminal}
          />
        )}
        {sessionId && !loading && (
          <div className="terminal-page__terminal-wrap">
            <Terminal
              sessionId={sessionId}
              kind="local"
              shellFamily={shellFamily ?? activeShell?.family}
              transport={transport}
              windowsPty={windowsPty}
            />
          </div>
        )}
      </div>
    </div>
  );
}
