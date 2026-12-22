import { cn } from '../../../lib/utils';
import { MIGRATION_SOURCES, MIGRATION_SOURCE_ORDER } from '../sources';
import type { MigrationSource } from '../../../types';

export interface SourcePickerProps {
  value: MigrationSource;
  onChange: (source: MigrationSource) => void;
  disabled?: boolean;
}

/** What to migrate from: one radio button per source. */
export function SourcePicker({ value, onChange, disabled }: SourcePickerProps) {
  return (
    <div
      className="migration-page__sources"
      role="radiogroup"
      aria-label="Migrate from"
    >
      {MIGRATION_SOURCE_ORDER.map((source) => {
        const info = MIGRATION_SOURCES[source];
        return (
          <label
            key={source}
            className={cn(
              'migration-page__source',
              value === source && 'migration-page__source--selected'
            )}
          >
            <input
              type="radio"
              className="migration-page__source-input"
              name="migration-source"
              value={source}
              checked={value === source}
              disabled={disabled}
              onChange={() => onChange(source)}
              aria-label={info.label}
            />
            <span className="migration-page__source-name">
              {info.label}
              {info.beta && <span className="migration-page__badge">Beta</span>}
            </span>
            <span className="migration-page__source-description">
              {info.description}
            </span>
          </label>
        );
      })}
    </div>
  );
}
