import { useState } from 'react';

interface NamespaceInputProps {
  /** The namespace in use; "all" for every one. */
  value: string;
  onChange: (namespace: string) => void;
  className: string;
  /** What an empty field stands for, when it is not every namespace. */
  placeholder?: string;
  'aria-label': string;
}

/**
 * The namespace, typed, for who may not list the ones there are. It is taken
 * with Enter or on leaving the field: each letter would ask the cluster.
 */
export function NamespaceInput({
  value,
  onChange,
  ...props
}: NamespaceInputProps) {
  const shown = value === 'all' ? '' : value;
  const [draft, setDraft] = useState({ of: shown, text: shown });
  // Another cluster, or another choice, brings another namespace.
  const text = draft.of === shown ? draft.text : shown;

  const take = () => {
    const namespace = text.trim() || 'all';
    if (namespace !== value) onChange(namespace);
  };

  return (
    <input
      type="text"
      value={text}
      placeholder="All namespaces, or type one"
      title="You may not list the namespaces of this cluster. Type the name of one, and press Enter."
      spellCheck={false}
      onChange={(event) => setDraft({ of: shown, text: event.target.value })}
      onBlur={take}
      onKeyDown={(event) => {
        if (event.key === 'Enter') take();
      }}
      {...props}
    />
  );
}
