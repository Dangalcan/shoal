import { useId } from 'react';
import { Loader2, PencilLine, RefreshCw } from 'lucide-react';
import type { MigrationFileFailure } from '../../../types';

/** The values typed for variables, and what the box does with them. */
export interface VariableValuesControl {
  /** What was typed so far, by variable name. */
  values: Record<string, string>;
  onChange: (name: string, value: string) => void;
  /** Converts the same files again, with the values typed. */
  onConvertAgain: () => void | Promise<void>;
  /** True while a conversion runs. */
  converting: boolean;
}

/** The variables the files left out lack, each once, by name. */
export function missingVariablesOf(failures: MigrationFileFailure[]): string[] {
  const names = new Set(
    failures.flatMap((failure) => failure.missingVariables ?? [])
  );
  return [...names].sort();
}

interface VariableValuesBoxProps extends VariableValuesControl {
  failures: MigrationFileFailure[];
  /** Other files were converted: converting again starts their review over. */
  hasManifests: boolean;
}

/**
 * Asks for the values of the variables that no variable file sets, for the
 * files that were left out because of them, and converts again. Nothing when
 * no file lacks any.
 */
export function VariableValuesBox({
  failures,
  hasManifests,
  values,
  onChange,
  onConvertAgain,
  converting,
}: VariableValuesBoxProps) {
  const id = useId();
  const names = missingVariablesOf(failures);
  if (names.length === 0) return null;

  const typedAny = names.some((name) => (values[name] ?? '').trim() !== '');
  const convert = () => {
    if (!converting && typedAny) void onConvertAgain();
  };

  return (
    <section
      className="migration-page__values"
      aria-label="Values for variables"
    >
      <p className="migration-page__values-title">
        <PencilLine size={14} />
        Type the values that are missing
      </p>
      <p className="migration-page__values-text">
        {names.length === 1
          ? 'A job file was left out because one of its variables has no value.'
          : 'Job files were left out because some of their variables have no value.'}{' '}
        Type what you would pass with <code>-var</code> and convert again. The
        values are used for this conversion only: Shoal does not save them.
      </p>
      <div className="migration-page__values-fields">
        {names.map((name) => (
          <div key={name} className="migration-page__values-field">
            <label htmlFor={`${id}-${name}`}>
              <code>{name}</code>
            </label>
            <input
              id={`${id}-${name}`}
              className="migration-page__input"
              value={values[name] ?? ''}
              onChange={(event) => onChange(name, event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') convert();
              }}
              disabled={converting}
              spellCheck={false}
              autoComplete="off"
            />
          </div>
        ))}
      </div>
      <p className="migration-page__hint">
        Text does for a number or <code>true</code>. A list or a map is typed as
        JSON: <code>[&quot;a&quot;, &quot;b&quot;]</code>,{' '}
        <code>{'{"key": "value"}'}</code>. A field left empty stays without a
        value.
        {hasManifests &&
          ' Converting again reads every file anew: changes made to the manifests below are not kept.'}
      </p>
      <div className="migration-page__actions">
        <button
          className="migration-page__primary-btn"
          onClick={convert}
          disabled={converting || !typedAny}
        >
          {converting ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <RefreshCw size={14} />
          )}
          Convert again
        </button>
      </div>
    </section>
  );
}
