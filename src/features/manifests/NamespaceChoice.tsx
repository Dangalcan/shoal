import { useEffect, useId, useState } from 'react';
import { cn } from '../../lib/utils';
import { useApi } from '../../services/api-context';
import type { ManifestApplyOptions } from '../../types.d';
import type { RecalledNamespace } from './apply-namespace-memory';

/**
 * Where what is applied goes: as written, or into one namespace. Shared by
 * the dialog of a manifest and the dialog of a folder.
 */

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

export interface NamespaceChoiceState {
  intoNamespace: boolean;
  setIntoNamespace: (into: boolean) => void;
  namespace: string;
  setNamespace: (namespace: string) => void;
  createNamespace: boolean;
  setCreateNamespace: (create: boolean) => void;
  /**
   * What to apply with; null while a namespace is asked for and the name is
   * missing or wrong.
   */
  options: ManifestApplyOptions | null;
}

/**
 * The state of the choice, starting from what was chosen last time.
 * Creating the namespace is never remembered: it is a decision of one apply.
 */
export function useNamespaceChoice(
  recalled: RecalledNamespace
): NamespaceChoiceState {
  const [intoNamespace, setIntoNamespace] = useState(recalled.chosen !== null);
  const [namespace, setNamespace] = useState(
    recalled.chosen ?? recalled.suggested
  );
  const [createNamespace, setCreateNamespace] = useState(false);

  const name = namespace.trim();
  const usable = name !== '' && namespaceProblem(name) === null;
  let options: ManifestApplyOptions | null = {};
  if (intoNamespace) {
    options = !usable
      ? null
      : createNamespace
        ? { namespace: name, createNamespace: true }
        : { namespace: name };
  }

  return {
    intoNamespace,
    setIntoNamespace,
    namespace,
    setNamespace,
    createNamespace,
    setCreateNamespace,
    options,
  };
}

interface NamespaceChoiceProps {
  choice: NamespaceChoiceState;
  /** The cluster whose namespaces are offered. */
  context: string;
  /** While kubectl runs. */
  disabled: boolean;
  /** Enter in the namespace field. */
  onEnter: () => void;
  /** What "as written" means for what is being applied. */
  writtenHint: string;
  /** What "into this namespace" does with what names another one. */
  namespaceHint: string;
}

/** The two choices, the namespace field and the box that creates it. */
export function NamespaceChoice({
  choice,
  context,
  disabled,
  onEnter,
  writtenHint,
  namespaceHint,
}: NamespaceChoiceProps) {
  const group = useId();
  const list = useClusterNamespaces(context);
  return (
    <fieldset className="apply-modal" disabled={disabled}>
      <legend className="apply-modal__legend">Namespace</legend>
      <Choice
        group={group}
        checked={!choice.intoNamespace}
        onChoose={() => choice.setIntoNamespace(false)}
        title="As written in the manifest"
        hint={writtenHint}
      />
      <Choice
        group={group}
        checked={choice.intoNamespace}
        onChoose={() => choice.setIntoNamespace(true)}
        title="Into this namespace"
        hint={namespaceHint}
      />
      <NamespaceField
        active={choice.intoNamespace}
        value={choice.namespace}
        onChange={choice.setNamespace}
        create={choice.createNamespace}
        onCreateChange={choice.setCreateNamespace}
        list={list}
        onEnter={onEnter}
      />
    </fieldset>
  );
}
