import { CheckCircle2, FolderOpen, XCircle } from 'lucide-react';
import { BaseModal } from '../../components/modals/BaseModal';
import { Button } from '../../components/ui/Button';
import { cn } from '../../lib/utils';
import type {
  Manifest,
  ManifestApplyOptions,
  ManifestApplyOutcome,
  ManifestFolder,
} from '../../types.d';
import type { RecalledNamespace } from './apply-namespace-memory';
import { ContextChoice, contextsOf, useContextChoice } from './ContextChoice';
import { NamespaceChoice, useNamespaceChoice } from './NamespaceChoice';

const manifestCount = (count: number) =>
  `${count} manifest${count === 1 ? '' : 's'}`;

function Outcomes({ outcomes }: { outcomes: ManifestApplyOutcome[] }) {
  const failed = outcomes.filter((outcome) => !outcome.applied).length;
  return (
    <div className="apply-modal apply-modal--results">
      <p className="apply-modal__summary" role="status">
        {failed === 0
          ? `${manifestCount(outcomes.length)} applied.`
          : `${failed} of ${manifestCount(outcomes.length)} could not be applied.`}
      </p>
      <ol
        className="apply-modal__outcomes"
        aria-label="Result of each manifest"
      >
        {outcomes.map((outcome) => (
          <li
            key={outcome.id}
            className={cn(
              'apply-modal__outcome',
              !outcome.applied && 'apply-modal__outcome--failed'
            )}
          >
            {outcome.applied ? (
              <CheckCircle2 size={16} aria-label="Applied" />
            ) : (
              <XCircle size={16} aria-label="Not applied" />
            )}
            <span className="apply-modal__outcome-text">
              <span className="apply-modal__outcome-name">{outcome.name}</span>
              {outcome.output && (
                <span className="apply-modal__outcome-output">
                  {outcome.output}
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

interface ApplyFolderModalProps {
  folder: ManifestFolder;
  /** The manifests directly inside it, which belong to one context at most. */
  manifests: Manifest[];
  /** Where this folder went last time, and the cluster's last namespace. */
  recalled: RecalledNamespace;
  /** True while kubectl runs. */
  running: boolean;
  /** What became of each manifest, once they were applied. */
  outcomes: ManifestApplyOutcome[] | null;
  onClose: () => void;
  onApply: (options: ManifestApplyOptions) => void;
}

/**
 * Applies the manifests of a folder together: what will be applied and
 * where, and afterwards what became of each. Rendered only while open (the
 * parent mounts it per folder), so its state starts fresh every time.
 */
export function ApplyFolderModal({
  folder,
  manifests,
  recalled,
  running,
  outcomes,
  onClose,
  onApply,
}: ApplyFolderModalProps) {
  const target = useContextChoice(contextsOf(manifests)[0] ?? '');
  const choice = useNamespaceChoice(recalled);
  const options = target.applyTo(choice.options);

  const apply = () => {
    if (!running && options) onApply(options);
  };

  return (
    <BaseModal
      isOpen
      onClose={onClose}
      title="Apply Folder"
      subtitle={`${folder.name}${target.context && ` → ${target.context}`}`}
      icon={<FolderOpen size={20} />}
      maxWidth="560px"
      data-testid="apply-folder-modal"
      footer={
        outcomes ? (
          <>
            {/* Keeps the only button on the right, where Apply was. */}
            <span aria-hidden="true" />
            <Button variant="primary" autoFocus onClick={onClose}>
              Done
            </Button>
          </>
        ) : (
          <>
            <button className="close-footer-button" onClick={onClose}>
              Cancel
            </button>
            <Button
              variant="primary"
              autoFocus
              onClick={apply}
              disabled={running || !options}
              loading={running}
            >
              {running
                ? 'Applying…'
                : `Apply ${manifestCount(manifests.length)}`}
            </Button>
          </>
        )
      }
    >
      {outcomes ? (
        <Outcomes outcomes={outcomes} />
      ) : (
        <>
          <div className="apply-modal apply-modal--contents">
            <p className="apply-modal__legend">
              {manifestCount(manifests.length)} of this folder
            </p>
            <ul className="apply-modal__manifests" aria-label="Manifests">
              {manifests.map((manifest) => (
                <li key={manifest.id}>{manifest.name}</li>
              ))}
            </ul>
            <p className="apply-modal__hint">
              One after another: namespaces, configuration and storage first,
              workloads after. Subfolders are not included.
            </p>
          </div>
          <ContextChoice choice={target} disabled={running} />
          <NamespaceChoice
            choice={choice}
            context={target.context}
            disabled={running}
            onEnter={apply}
            writtenHint="Objects that name no namespace go to the default one of the context."
            namespaceHint="For the objects that name none. Nothing is applied when a manifest names another one."
          />
        </>
      )}
    </BaseModal>
  );
}
