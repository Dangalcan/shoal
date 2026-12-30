import { useEffect, useId, useState } from 'react';
import { errorToast } from '../../lib/error-toast';
import { useApi } from '../../services/api-context';

/**
 * The Automatic updates row of Settings → About & Support. The builds that
 * never update themselves do not have it.
 */
export function AutomaticUpdatesSetting() {
  const api = useApi();
  const id = useId();
  /** Null until the main process says, and in a build without updates. */
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getAutomaticUpdates()
      .then((result) => {
        if (active && result.success) setEnabled(result.data);
      })
      .catch(() => {
        // Nothing to show: what it would say is not known.
      });
    return () => {
      active = false;
    };
  }, [api]);

  if (enabled === null) return null;

  const change = async (next: boolean) => {
    const result = await api.setAutomaticUpdates(next);
    if (result.success) setEnabled(next);
    else {
      errorToast('Could not change the automatic updates', {
        description: result.error,
      });
    }
  };

  return (
    <div className="settings-form__row">
      <div>
        <label className="settings-form__label" htmlFor={id}>
          Automatic updates
        </label>
        <p className="settings-form__hint">
          Looks for a new version on GitHub every time Shoal starts, and
          downloads it. Off, it only looks when you choose Check for updates.
        </p>
      </div>
      <input
        id={id}
        type="checkbox"
        checked={enabled}
        onChange={(event) => void change(event.target.checked)}
        className="settings-form__checkbox"
      />
    </div>
  );
}
