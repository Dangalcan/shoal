import { useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { BaseModal } from '../../components/modals/BaseModal';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Field';
import { useClusterContext } from '../clusters/ClusterContext';
import type { Manifest, ManifestFolder } from '../../types.d';
import { contextsOf, isContextGone } from './ContextChoice';
import { manifestCount } from './folder-manifests';

/** Before the context in the value of its option: '' is none chosen yet. */
const TO = 'to:';

const contextsByName = (manifests: Manifest[]): string[] =>
  contextsOf(manifests).sort((a, b) => a.localeCompare(b));

/** From where they move: how many there are of each context. */
function origins(manifests: Manifest[], clusters: string[]): string[] {
  const countOf = (context: string) =>
    manifests.filter((manifest) => manifest.cluster_context === context).length;
  const lines = contextsByName(manifests).map((context) => {
    const gone = isContextGone(context, clusters);
    return `${manifestCount(countOf(context))} of ${context}${gone ? ' (not in the kubeconfig)' : ''}`;
  });
  const loose = countOf('');
  return loose > 0
    ? [...lines, `${manifestCount(loose)} without a context`]
    : lines;
}

/** What the chosen context means for the manifests of the folder. */
function notesOn(
  context: string,
  manifests: Manifest[],
  moving: Manifest[],
  clusters: string[]
): string[] {
  const staying = manifests.length - moving.length;
  if (moving.length === 0) {
    return [
      context
        ? `There is nothing to move: they are all in ${context} already.`
        : 'There is nothing to move: none of them has a context.',
    ];
  }
  const notes: string[] = [];
  if (staying > 0) {
    notes.push(
      context
        ? `${manifestCount(staying)} ${staying === 1 ? 'is' : 'are'} in ${context} already.`
        : `${manifestCount(staying)} ${staying === 1 ? 'has' : 'have'} none already.`
    );
  }
  if (!context) {
    notes.push('Shoal asks for a context each time you apply them.');
  }
  // Of a cluster that is gone there is nothing to go and delete.
  const left = contextsByName(moving).filter(
    (other) => !isContextGone(other, clusters)
  );
  if (left.length > 0) {
    notes.push(
      `What you applied to ${left.join(' or ')} is still there: moving a manifest changes nothing in the clusters.`
    );
  }
  return notes;
}

interface FolderContextModalProps {
  folder: ManifestFolder;
  /** The manifests directly inside it. */
  manifests: Manifest[];
  running: boolean;
  onClose: () => void;
  onMove: (context: string) => void;
}

/**
 * Asks to which context the manifests of a folder move, and says from which.
 * No context is proposed: the one in use is of another cluster as often as
 * not. Rendered only while open, so its choice starts empty every time.
 */
export function FolderContextModal({
  folder,
  manifests,
  running,
  onClose,
  onMove,
}: FolderContextModalProps) {
  const { clusters } = useClusterContext();
  const [choice, setChoice] = useState('');

  const context = choice ? choice.slice(TO.length) : null;
  const moving =
    context === null
      ? []
      : manifests.filter((manifest) => manifest.cluster_context !== context);

  return (
    <BaseModal
      isOpen
      onClose={onClose}
      title="Change Context"
      subtitle={folder.name}
      icon={<ArrowRightLeft size={20} />}
      maxWidth="560px"
      data-testid="folder-context-modal"
      footer={
        <>
          <button className="close-footer-button" onClick={onClose}>
            Cancel
          </button>
          <Button
            variant="primary"
            onClick={() => context !== null && onMove(context)}
            disabled={running || moving.length === 0}
            loading={running}
          >
            {moving.length > 0
              ? `Move ${manifestCount(moving.length)}`
              : 'Move manifests'}
          </Button>
        </>
      }
    >
      <div className="apply-modal apply-modal--contents">
        <p className="apply-modal__legend">
          {manifestCount(manifests.length)} of this folder
        </p>
        <ul className="apply-modal__manifests" aria-label="Current contexts">
          {origins(manifests, clusters).map((line) => (
            <li key={line} title={line}>
              {line}
            </li>
          ))}
        </ul>
        <p className="apply-modal__hint">
          The same ones that Apply folder applies: subfolders are not included.
        </p>
      </div>
      <div className="apply-modal apply-modal--context">
        <p className="apply-modal__legend">Move them to</p>
        <Select
          ariaLabel="Context to move to"
          value={choice}
          onChange={setChoice}
          disabled={running}
          options={[
            { value: '', label: 'Choose a context' },
            { value: TO, label: 'None: ask when they are applied' },
            ...clusters.map((name) => ({ value: `${TO}${name}`, label: name })),
          ]}
        />
        <div role="status">
          {context !== null &&
            notesOn(context, manifests, moving, clusters).map((note) => (
              <p key={note} className="apply-modal__hint">
                {note}
              </p>
            ))}
        </div>
      </div>
    </BaseModal>
  );
}
