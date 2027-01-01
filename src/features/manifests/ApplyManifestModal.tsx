import { Play } from 'lucide-react';
import { BaseModal } from '../../components/modals/BaseModal';
import { Button } from '../../components/ui/Button';
import type { Manifest, ManifestApplyOptions } from '../../types.d';
import type { RecalledNamespace } from './apply-namespace-memory';
import { ContextChoice, useContextChoice } from './ContextChoice';
import { NamespaceChoice, useNamespaceChoice } from './NamespaceChoice';

interface ApplyManifestModalProps {
  manifest: Manifest;
  /** Where this manifest went last time, and the cluster's last namespace. */
  recalled: RecalledNamespace;
  /** True while kubectl runs. */
  running: boolean;
  onClose: () => void;
  onApply: (options: ManifestApplyOptions) => void;
}

/**
 * Asks where a manifest goes before it is applied: as it is written, or into
 * one namespace, and to which context when it has none. Rendered only while
 * open (the parent mounts it per manifest), so its state starts fresh every
 * time.
 */
export function ApplyManifestModal({
  manifest,
  recalled,
  running,
  onClose,
  onApply,
}: ApplyManifestModalProps) {
  const target = useContextChoice(manifest.cluster_context);
  const choice = useNamespaceChoice(recalled);
  const options = target.applyTo(choice.options);

  const apply = () => {
    if (!running && options) onApply(options);
  };

  return (
    <BaseModal
      isOpen
      onClose={onClose}
      title="Apply Manifest"
      subtitle={`${manifest.name}${target.context && ` → ${target.context}`}`}
      icon={<Play size={20} />}
      maxWidth="520px"
      data-testid="apply-manifest-modal"
      footer={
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
            {running ? 'Applying…' : 'Apply'}
          </Button>
        </>
      }
    >
      <ContextChoice choice={target} disabled={running} />
      <NamespaceChoice
        choice={choice}
        context={target.context}
        disabled={running}
        onEnter={apply}
        writtenHint="Objects that name no namespace go to the default one of the context."
        namespaceHint="For the objects that name none. A manifest that names another one is not applied."
      />
    </BaseModal>
  );
}
