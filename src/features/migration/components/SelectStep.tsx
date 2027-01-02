import type { ReactNode } from 'react';
import { FileUp, Loader2 } from 'lucide-react';
import { Button } from '../../../components/ui';
import type { MigrationSource } from '../../../types';

interface SelectTexts {
  title: string;
  subtitle: ReactNode;
  button: string;
}

const TEXTS: Record<MigrationSource, SelectTexts> = {
  compose: {
    title: 'Convert a docker-compose file to Kubernetes manifests',
    subtitle: (
      <>
        Pick a <code>docker-compose.yml</code> and kompose will generate
        Deployments, Services and PersistentVolumeClaims you can review before
        importing.
      </>
    ),
    button: 'Select compose file',
  },
  nomad: {
    title: 'Convert Nomad jobs to Kubernetes manifests',
    subtitle: (
      <>
        Pick one or more job files (<code>.nomad.hcl</code>) or jobs exported
        with <code>nomad job inspect</code> (<code>.json</code>). Every group
        becomes a workload you can review, with what could not be converted,
        before importing.
      </>
    ),
    button: 'Select job files',
  },
};

/** The last part of a path, whichever way its separators lean. */
export function fileNameOf(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath;
}

/** The variable files of a source that has them, and how to change them. */
export interface VariableFilesControl {
  /** The files picked so far, in the order they are applied. */
  filePaths: string[];
  onAdd: () => void | Promise<void>;
  onClear: () => void;
}

/** Variable files by name, in the order they are applied. */
export function VariableFileList({
  filePaths,
  label,
}: {
  filePaths: string[];
  label: string;
}) {
  return (
    <ol className="migration-page__variables-list" aria-label={label}>
      {filePaths.map((filePath) => (
        <li key={filePath} title={filePath}>
          <code>{fileNameOf(filePath)}</code>
        </li>
      ))}
    </ol>
  );
}

function VariableFiles({
  filePaths,
  onAdd,
  onClear,
  disabled,
}: VariableFilesControl & { disabled: boolean }) {
  if (filePaths.length === 0) {
    return (
      <div className="migration-page__variables">
        <p className="migration-page__variables-text">
          Do your job files take their values from variable files (what you pass
          as <code>-var-file</code>)? Add the ones for every job before you pick
          the jobs. Files for one job only, and values no file sets, can be
          given afterwards.
        </p>
        <Button variant="secondary" onClick={onAdd} disabled={disabled}>
          Add variable files
        </Button>
      </div>
    );
  }
  return (
    <div className="migration-page__variables">
      <p className="migration-page__variables-text">
        Job files will be read with the values of:
      </p>
      <VariableFileList filePaths={filePaths} label="Variable files" />
      {filePaths.length > 1 && (
        <p className="migration-page__variables-text">
          In this order: a later file wins over an earlier one.
        </p>
      )}
      <div className="migration-page__actions">
        <Button variant="secondary" onClick={onAdd} disabled={disabled}>
          Add more
        </Button>
        <Button variant="secondary" onClick={onClear} disabled={disabled}>
          Remove all
        </Button>
      </div>
    </div>
  );
}

export interface SelectStepProps {
  source: MigrationSource;
  converting: boolean;
  onSelect: () => void;
  /** Only for a source whose files take variable files. */
  variableFiles?: VariableFilesControl;
}

/** Select step: what the source takes, and the button that picks it. */
export function SelectStep({
  source,
  converting,
  onSelect,
  variableFiles,
}: SelectStepProps) {
  const { title, subtitle, button } = TEXTS[source];
  return (
    <div className="migration-page__select">
      <FileUp size={48} className="migration-page__select-icon" />
      <p className="migration-page__select-title">{title}</p>
      <p className="migration-page__select-subtitle">{subtitle}</p>
      <Button onClick={onSelect} disabled={converting}>
        {converting ? (
          <Loader2 size={14} className="icon-spin" />
        ) : (
          <FileUp size={14} />
        )}
        {converting ? 'Converting...' : button}
      </Button>
      {variableFiles && (
        <VariableFiles {...variableFiles} disabled={converting} />
      )}
    </div>
  );
}
