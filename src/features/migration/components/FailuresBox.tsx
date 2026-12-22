import { FileX } from 'lucide-react';
import type { MigrationFileFailure } from '../../../types';

/** The files of the selection that gave no manifest, and why. */
export function FailuresBox({
  failures,
}: {
  failures: MigrationFileFailure[];
}) {
  if (failures.length === 0) return null;
  return (
    <section
      className="migration-page__warnings migration-page__warnings--failures"
      aria-label={`Files left out (${failures.length})`}
    >
      <p className="migration-page__warnings-title">
        <FileX size={14} />
        {failures.length === 1
          ? '1 file was left out'
          : `${failures.length} files were left out`}
      </p>
      <ul>
        {failures.map((failure, index) => (
          <li key={`${failure.fileName}-${index}`}>
            <code>{failure.fileName}</code>: {failure.error}
          </li>
        ))}
      </ul>
    </section>
  );
}
