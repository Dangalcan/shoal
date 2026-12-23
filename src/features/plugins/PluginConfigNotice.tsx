import { AlertTriangle } from 'lucide-react';
import type { PluginConfigProblem } from '../../../electron/types/plugin-types';

interface PluginConfigNoticeProps {
  problem: PluginConfigProblem;
  onDismiss: () => void;
}

/**
 * Says that the plugin settings could not be read when Shoal started. The
 * plugins run all the same, with their defaults, and without this the only
 * trace would be a line in the log: a plugin switched off would be on again
 * and its settings gone, with nothing on screen to say why.
 */
export function PluginConfigNotice({
  problem,
  onDismiss,
}: PluginConfigNoticeProps) {
  return (
    <div className="plugins-notice" role="alert">
      <AlertTriangle
        size={18}
        className="plugins-notice__icon"
        aria-hidden="true"
      />
      <div className="plugins-notice__text">
        <p className="plugins-notice__title">
          Plugin settings could not be read
        </p>
        <p className="plugins-notice__detail">
          The file that holds them could not be used when Shoal started, so
          every plugin is back to its defaults: which ones are enabled, what you
          had set in them and their licenses.{' '}
          {problem.keptAs ? (
            <>
              The file was kept as <code>{problem.keptAs}</code> in Shoal&apos;s
              data folder, beside the <code>logs</code> folder, in case you need
              something from it.
            </>
          ) : (
            'The file could not be kept aside; the application log has the reason.'
          )}
        </p>
      </div>
      <button
        type="button"
        className="plugins-notice__dismiss"
        onClick={onDismiss}
      >
        Dismiss
      </button>
    </div>
  );
}
