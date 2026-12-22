import type { ReactNode } from 'react';
import { FileUp, Loader2 } from 'lucide-react';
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

export interface SelectStepProps {
  source: MigrationSource;
  converting: boolean;
  onSelect: () => void;
}

/** Select step: what the source takes, and the button that picks it. */
export function SelectStep({ source, converting, onSelect }: SelectStepProps) {
  const { title, subtitle, button } = TEXTS[source];
  return (
    <div className="migration-page__select">
      <FileUp size={48} className="migration-page__select-icon" />
      <p className="migration-page__select-title">{title}</p>
      <p className="migration-page__select-subtitle">{subtitle}</p>
      <button
        className="migration-page__primary-btn"
        onClick={onSelect}
        disabled={converting}
      >
        {converting ? (
          <Loader2 size={14} className="animate-spin" />
        ) : (
          <FileUp size={14} />
        )}
        {converting ? 'Converting...' : button}
      </button>
    </div>
  );
}
