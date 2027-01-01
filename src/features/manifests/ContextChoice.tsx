import { useState } from 'react';
import { Select } from '../../components/ui/Field';
import { useClusterContext } from '../clusters/ClusterContext';
import type { Manifest, ManifestApplyOptions } from '../../types.d';

/** The contexts that some manifests belong to; those with none do not count. */
export const contextsOf = (manifests: Manifest[]): string[] => [
  ...new Set(manifests.map((m) => m.cluster_context).filter(Boolean)),
];

/**
 * Whether the kubeconfig no longer has the context of a manifest. With no
 * list, because it failed or is on its way, nothing says so.
 */
export const isContextGone = (context: string, clusters: string[]): boolean =>
  context !== '' && clusters.length > 0 && !clusters.includes(context);

export interface ContextChoiceState {
  /** Where it goes; empty until one is chosen. */
  context: string;
  /** What is asked, and why; null when the manifest already says where. */
  question: string | null;
  setContext: (context: string) => void;
  contexts: string[];
  /** `options` with the context that was asked for; null until there is one. */
  applyTo: (
    options: ManifestApplyOptions | null
  ) => ManifestApplyOptions | null;
}

/**
 * Where what is applied goes: to its own context, and nothing is asked. A
 * manifest that has none is asked for one, and so is a manifest whose context
 * is no longer in the kubeconfig, which could not be applied at all.
 */
export function useContextChoice(own: string): ContextChoiceState {
  const { clusters, currentContext } = useClusterContext();
  // The one in use is the likely answer for a manifest of no cluster. It is
  // not for one that was written for another cluster.
  const [chosen, setContext] = useState(own ? '' : currentContext);

  let question: string | null = null;
  if (!own) question = 'It belongs to no context.';
  else if (isContextGone(own, clusters))
    question = `"${own}" is not in the kubeconfig any more.`;

  const applyTo = (options: ManifestApplyOptions | null) => {
    if (!question || !options) return options;
    return chosen ? { ...options, contextName: chosen } : null;
  };

  return {
    context: question ? chosen : own,
    question,
    setContext,
    contexts: clusters,
    applyTo,
  };
}

interface ContextChoiceProps {
  choice: ContextChoiceState;
  /** While kubectl runs. */
  disabled: boolean;
}

/** The field that asks for the context, or nothing when it is known. */
export function ContextChoice({ choice, disabled }: ContextChoiceProps) {
  if (!choice.question) return null;
  return (
    <div className="apply-modal apply-modal--context">
      <p className="apply-modal__legend">Context</p>
      <Select
        ariaLabel="Context to apply to"
        value={choice.context}
        onChange={choice.setContext}
        disabled={disabled}
        options={[
          { value: '', label: 'Choose where to apply it' },
          ...choice.contexts,
        ]}
      />
      <p className="apply-modal__hint">
        {choice.question}{' '}
        {choice.contexts.length > 0
          ? 'Shoal asks for one each time you apply it.'
          : 'Shoal has found none in the kubeconfig to apply it to.'}
      </p>
    </div>
  );
}
