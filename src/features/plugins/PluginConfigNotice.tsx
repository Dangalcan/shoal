import { Notice } from '../../components/ui';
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
    <Notice
      className="plugins-notice"
      role="alert"
      title="Plugin settings could not be read"
      action={
        <button type="button" className="btn btn--warning" onClick={onDismiss}>
          Dismiss
        </button>
      }
    >
      <p>
        The file that holds them could not be used when Shoal started, so every
        plugin is back to its defaults: which ones are enabled, what you had set
        in them and their licenses.{' '}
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
    </Notice>
  );
}
