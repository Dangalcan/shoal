import { useId } from 'react';
import { ChevronRight, FileCog, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '../../../components/ui';
import type { MigrationFileFailure } from '../../../types';
import { fileNameOf, VariableFileList } from './SelectStep';
import type { VariableFilesControl } from './SelectStep';

/** The variable files of a conversion, and what the box does with them. */
export interface JobVariableFilesControl {
  /** The ones for every job file. */
  shared: VariableFilesControl;
  /** The ones of single job files, by the index of the job file. */
  own: Record<number, string[]>;
  onAddOwn: (file: number) => void | Promise<void>;
  onClearOwn: (file: number) => void;
  /** They are not the ones the page was converted with. */
  changed: boolean;
}

interface JobVariableFilesBoxProps extends JobVariableFilesControl {
  /** The files that were converted, as picked in the dialog. */
  filePaths: string[];
  failures: MigrationFileFailure[];
  hasManifests: boolean;
  /** True while a conversion runs. */
  converting: boolean;
  onConvertAgain: () => void | Promise<void>;
}

function Row({
  name,
  label = name,
  title,
  filePaths,
  onAdd,
  onClear,
  disabled,
}: VariableFilesControl & {
  name: string;
  /** The name inside a sentence. */
  label?: string;
  title?: string;
  disabled: boolean;
}) {
  return (
    <li className="migration-page__job-files-row">
      <span className="migration-page__job-files-name" title={title}>
        {title ? <code>{name}</code> : name}
      </span>
      {filePaths.length > 0 && (
        <VariableFileList
          filePaths={filePaths}
          label={`Variable files of ${label}`}
        />
      )}
      <span className="migration-page__job-files-actions">
        <Button
          variant="secondary"
          onClick={onAdd}
          disabled={disabled}
          aria-label={`Add variable files to ${label}`}
        >
          Add
        </Button>
        {filePaths.length > 0 && (
          <Button
            variant="secondary"
            onClick={onClear}
            disabled={disabled}
            aria-label={`Remove the variable files of ${label}`}
          >
            Remove all
          </Button>
        )}
      </span>
    </li>
  );
}

/** A job exported as JSON already has the values of its variables. */
const takesVariables = (filePath: string) => !/\.json$/i.test(filePath);

/**
 * Gives each job file variable files of its own, beside the ones for every
 * job file, and converts again. Closed until a file is left out for its
 * variables or the files are changed, and nothing for a selection of jobs
 * exported as JSON.
 */
export function JobVariableFilesBox({
  filePaths,
  failures,
  hasManifests,
  shared,
  own,
  onAddOwn,
  onClearOwn,
  changed,
  converting,
  onConvertAgain,
}: JobVariableFilesBoxProps) {
  const id = useId();
  if (!filePaths.some(takesVariables)) return null;

  const open =
    changed ||
    Object.keys(own).length > 0 ||
    failures.some(
      (failure) => failure.missingVariables || failure.undeclaredVariables
    );
  return (
    <details className="migration-page__values" open={open}>
      <summary className="migration-page__values-title" id={id}>
        <ChevronRight
          size={14}
          className="migration-page__values-chevron"
          aria-hidden="true"
        />
        <FileCog size={14} />
        Variable files of each job
      </summary>
      <div className="migration-page__values-body">
        <p className="migration-page__values-text">
          The files for every job come first, then the ones of the job itself. A
          later file wins over an earlier one.
        </p>
        <ul className="migration-page__job-files" aria-labelledby={id}>
          <Row
            name="Every job"
            label="every job"
            {...shared}
            disabled={converting}
          />
          {filePaths.map(
            (filePath, file) =>
              takesVariables(filePath) && (
                <Row
                  key={filePath}
                  name={fileNameOf(filePath)}
                  title={filePath}
                  filePaths={own[file] ?? []}
                  onAdd={() => onAddOwn(file)}
                  onClear={() => onClearOwn(file)}
                  disabled={converting}
                />
              )
          )}
        </ul>
        {hasManifests && (
          <p className="migration-page__hint">
            Converting again reads every file anew: changes made to the
            manifests below are not kept.
          </p>
        )}
        <div className="migration-page__actions">
          <Button onClick={onConvertAgain} disabled={converting || !changed}>
            {converting ? (
              <Loader2 size={14} className="icon-spin" />
            ) : (
              <RefreshCw size={14} />
            )}
            Convert with these files
          </Button>
        </div>
      </div>
    </details>
  );
}
