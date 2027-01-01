import { useEffect, useId, useState } from 'react';
import {
  DEFAULT_PLUGIN_RESTARTS,
  MAX_PLUGIN_RESTARTS,
} from '../../../electron/shared/plugin-restarts';
import { errorToast } from '../../lib/error-toast';
import { useApi } from '../../services/api-context';

const nameOf = (count: number): string => {
  if (count === 0) return 'Never';
  const times = count === 1 ? '1 time' : `${count} times`;
  return count === DEFAULT_PLUGIN_RESTARTS ? `${times} (default)` : times;
};

/** How often Shoal starts a plugin again by itself, in Settings. */
export function PluginRestartsSetting() {
  const api = useApi();
  const id = useId();
  /** Null until the main process says. */
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getPluginRestarts()
      .then((result) => {
        if (active && result.success) setCount(result.data);
      })
      .catch(() => {
        // Nothing to show: what it would say is not known.
      });
    return () => {
      active = false;
    };
  }, [api]);

  if (count === null) return null;

  const change = async (next: number) => {
    const result = await api.setPluginRestarts(next);
    if (result.success) setCount(next);
    else {
      errorToast('Could not change the restarts of the plugins', {
        description: result.error,
      });
    }
  };

  return (
    <div className="settings-form__group">
      <label className="settings-form__label" htmlFor={id}>
        Restart Plugins That Stop
      </label>
      <select
        id={id}
        value={count}
        onChange={(event) => void change(Number(event.target.value))}
        className="settings-form__input"
      >
        {Array.from({ length: MAX_PLUGIN_RESTARTS + 1 }, (_, option) => (
          <option key={option} value={option}>
            {nameOf(option)}
          </option>
        ))}
      </select>
      <p className="settings-form__hint">
        How many times in a row Shoal starts a plugin again when its process
        stops. After that it tells you, and you can enable it in Plugins.
      </p>
    </div>
  );
}
