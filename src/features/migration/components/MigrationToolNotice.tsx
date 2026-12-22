import type { ReactNode } from 'react';
import { ToolMissingPanel } from '../../../components/common/ToolMissingPanel';
import { MIGRATION_SOURCES } from '../sources';
import type { MigrationSource } from '../../../types';

export interface MigrationToolNoticeProps {
  source: MigrationSource;
  onOpenInstallDocs: () => void;
  onRecheck: () => void;
}

/**
 * Shown when the CLI tool of a source is not on PATH. For a source that
 * cannot do without it, in place of the select step; for one that only needs
 * it for some files, as a banner above it.
 */
export function MigrationToolNotice({
  source,
  onOpenInstallDocs,
  onRecheck,
}: MigrationToolNoticeProps) {
  const { tool, toolRequired } = MIGRATION_SOURCES[source];
  const link = (
    <button
      type="button"
      className="tool-missing__link"
      onClick={onOpenInstallDocs}
    >
      {tool}
    </button>
  );
  const descriptions: Record<MigrationSource, ReactNode> = {
    compose: (
      <p>
        The migration tool uses {link} (a CNCF project) to convert compose
        files. Install it and make sure it is on your PATH.
      </p>
    ),
    nomad: (
      <p>
        Job files (<code>.nomad.hcl</code>) are read with the {link} CLI, on
        this computer. Install it and make sure it is on your PATH, or pick jobs
        exported as JSON (<code>nomad job inspect</code>), which need nothing.
      </p>
    ),
  };

  return (
    <ToolMissingPanel
      title={`${tool} not found`}
      description={descriptions[source]}
      onOpenInstallDocs={onOpenInstallDocs}
      onRecheck={onRecheck}
      compact={!toolRequired}
    />
  );
}
