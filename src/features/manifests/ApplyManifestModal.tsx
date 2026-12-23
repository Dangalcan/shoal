import { useEffect, useId, useState } from 'react';
import { Play } from 'lucide-react';
import { BaseModal } from '../../components/modals/BaseModal';
import { Button } from '../../components/ui/Button';
import { cn } from '../../lib/utils';
import { useApi } from '../../services/api-context';
import type { Manifest, ManifestApplyOptions } from '../../types.d';
import type { RecalledNamespace } from './apply-namespace-memory';

/** A Kubernetes namespace: an RFC 1123 label. */
const NAMESPACE = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const MAX_NAMESPACE_LENGTH = 63;

/** What is wrong with a namespace as typed; null when it can be used. */
export function namespaceProblem(name: string): string | null {
  if (name === '') return null;
  if (name === 'all') {
    return 'In Shoal "all" stands for every namespace. Choose another name.';
  }
  if (name.length > MAX_NAMESPACE_LENGTH || !NAMESPACE.test(name)) {
    return 'Lowercase letters, digits and hyphens, at most 63 characters, starting and ending with a letter or a digit.';
  }
  return null;
}

/** The namespaces of a cluster; null while unknown, 'failed' when unlisted. */
type NamespaceList = string[] | 'failed' | null;

/**
 * The cluster's namespaces, as suggestions. The dialog works without them:
 * listing namespaces is often not allowed on a shared cluster.
 */
function useClusterNamespaces(context: string): NamespaceList {
  const api = useApi();
  const [list, setList] = useState<NamespaceList>(null);
  useEffect(() => {
    let current = true;
    api.getNamespaces(context).then(
      (result) => {
        if (current) setList(result.success ? result.data : 'failed');
      },
      () => {
        if (current) setList('failed');
      }
    );
    return () => {
      current = false;
    };
  }, [api, context]);
  return list;
}

/** What the line under the namespace field says about the name typed. */
function noteAbout(
  name: string,
  problem: string | null,
  list: NamespaceList
): string {
  if (problem) return problem;
  if (list === 'failed') {
    return 'The namespaces of this cluster could not be listed; type the name.';
  }
  if (list && name !== '' && !list.includes(name)) {
    return `This cluster has no namespace "${name}" yet.`;
  }
  return '';
}

interface ChoiceProps {
  group: string;
  checked: boolean;
  onChoose: () => void;
  title: string;
  hint: string;
}

function Choice({ group, checked, onChoose, title, hint }: ChoiceProps) {
  return (
    <label className="apply-modal__choice">
      <input type="radio" name={group} checked={checked} onChange={onChoose} />
      <span className="apply-modal__choice-text">
        <span className="apply-modal__choice-title">{title}</span>
        <span className="apply-modal__hint">{hint}</span>
      </span>
    </label>
  );
}

interface NamespaceFieldProps {
  /** False while "as written" is chosen: shown, and not editable. */
  active: boolean;
  value: string;
  onChange: (value: string) => void;
  create: boolean;
  onCreateChange: (create: boolean) => void;
  list: NamespaceList;
  onEnter: () => void;
}

function NamespaceField({
  active,
  value,
  onChange,
  create,
  onCreateChange,
  list,
  onEnter,
}: NamespaceFieldProps) {
  const ids = useId();
  const name = value.trim();
  const problem = namespaceProblem(name);
  const wrong = active && problem !== null;
  return (
    <div
      className={cn(
        'apply-modal__namespace',
        !active && 'apply-modal__namespace--off'
      )}
    >
      <input
        type="text"
        className={cn(
          'ui-field__control',
          'ui-input',
          'ui-input--mono',
          wrong && 'ui-input--invalid'
        )}
        aria-label="Namespace to apply to"
        aria-invalid={wrong || undefined}
        aria-describedby={`${ids}-note`}
        list={`${ids}-namespaces`}
        placeholder="my-namespace"
        spellCheck={false}
        autoComplete="off"
        value={value}
        disabled={!active}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onEnter();
        }}
      />
      <datalist id={`${ids}-namespaces`}>
        {Array.isArray(list) &&
          list.map((option) => <option key={option} value={option} />)}
      </datalist>
      <p
        id={`${ids}-note`}
        className={cn('apply-modal__note', wrong && 'apply-modal__note--error')}
        role={wrong ? 'alert' : undefined}
      >
        {active ? noteAbout(name, problem, list) : ''}
      </p>
      <label className="apply-modal__create">
        <input
          type="checkbox"
          checked={create}
          disabled={!active}
          onChange={(event) => onCreateChange(event.target.checked)}
        />
        Create the namespace if it does not exist
      </label>
    </div>
  );
}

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
 * one namespace. Rendered only while open (the parent mounts it per
 * manifest), so its state starts fresh every time.
 */
export function ApplyManifestModal({
  manifest,
  recalled,
  running,
  onClose,
  onApply,
}: ApplyManifestModalProps) {
  const group = useId();
  const [intoNamespace, setIntoNamespace] = useState(recalled.chosen !== null);
  const [namespace, setNamespace] = useState(
    recalled.chosen ?? recalled.suggested
  );
  const [createNamespace, setCreateNamespace] = useState(false);
  const list = useClusterNamespaces(manifest.cluster_context);

  const name = namespace.trim();
  const usable = name !== '' && namespaceProblem(name) === null;
  const canApply = !running && (!intoNamespace || usable);

  const apply = () => {
    if (!canApply) return;
    if (!intoNamespace) return onApply({});
    onApply(
      createNamespace
        ? { namespace: name, createNamespace: true }
        : { namespace: name }
    );
  };

  return (
    <BaseModal
      isOpen
      onClose={onClose}
      title="Apply Manifest"
      subtitle={`${manifest.name} → ${manifest.cluster_context}`}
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
            disabled={!canApply}
            loading={running}
          >
            {running ? 'Applying…' : 'Apply'}
          </Button>
        </>
      }
    >
      <fieldset className="apply-modal" disabled={running}>
        <legend className="apply-modal__legend">Namespace</legend>
        <Choice
          group={group}
          checked={!intoNamespace}
          onChoose={() => setIntoNamespace(false)}
          title="As written in the manifest"
          hint="Objects that name no namespace go to the default one of the context."
        />
        <Choice
          group={group}
          checked={intoNamespace}
          onChoose={() => setIntoNamespace(true)}
          title="Into this namespace"
          hint="For the objects that name none. A manifest that names another one is not applied."
        />
        <NamespaceField
          active={intoNamespace}
          value={namespace}
          onChange={setNamespace}
          create={createNamespace}
          onCreateChange={setCreateNamespace}
          list={list}
          onEnter={apply}
        />
      </fieldset>
    </BaseModal>
  );
}
