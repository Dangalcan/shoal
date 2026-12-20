import { useId } from 'react';
import { useVerboseLogging } from './useVerboseLogging';

/** The Verbose logging row of Settings → About & Support. */
export function VerboseLoggingSetting() {
  const { verbose, setVerbose } = useVerboseLogging();
  const id = useId();

  return (
    <div className="settings-form__row">
      <div>
        <label className="settings-form__label" htmlFor={id}>
          Verbose logging
        </label>
        <p className="settings-form__hint">
          Also logs each request, without what you type or save. Turns off when
          Shoal closes.
        </p>
      </div>
      <input
        id={id}
        type="checkbox"
        checked={verbose}
        onChange={(event) => void setVerbose(event.target.checked)}
        className="settings-form__checkbox"
      />
    </div>
  );
}
