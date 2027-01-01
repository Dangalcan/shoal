import { RadioGroup } from '../../../components/ui';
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
    <RadioGroup
      value={value}
      onChange={(source) => onChange(source as MigrationSource)}
      disabled={disabled}
      className="migration-page__sources"
      ariaLabel="Migrate from"
      options={MIGRATION_SOURCE_ORDER.map((source) => {
        const { label, beta, description } = MIGRATION_SOURCES[source];
        return {
          value: source,
          label: beta ? (
            <>
              {label} <span className="migration-page__badge">Beta</span>
            </>
          ) : (
            label
          ),
          hint: description,
        };
      })}
    />
  );
}
