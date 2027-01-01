import { useId } from 'react';
import { useClusterContext } from '../clusters/ClusterContext';
import { isContextGone } from './ContextChoice';
import type { UseManifestEditorResult } from './useManifestEditor';

interface NotesOptions {
  context: string;
  /** The context it leaves when it is saved; empty when it stays. */
  movedFrom: string;
  /** The contexts of the other manifests of its folder. */
  folderContexts: string[];
  clusters: string[];
}

/** What the chosen context means for this manifest, if it means anything. */
function notesOn({
  context,
  movedFrom,
  folderContexts,
  clusters,
}: NotesOptions): string[] {
  const notes: string[] = [];
  if (!context) {
    notes.push('Shoal asks for one each time you apply it.');
  } else if (isContextGone(context, clusters)) {
    notes.push(
      `"${context}" is not in the kubeconfig any more. Shoal asks for another one each time you apply it, until you choose one here.`
    );
  }
  // Of a cluster that is gone there is nothing to go and delete.
  if (movedFrom && !isContextGone(movedFrom, clusters)) {
    notes.push(`If you applied it to ${movedFrom}, it is still there.`);
  }
  const others = folderContexts.filter((other) => other !== context);
  if (context && others.length > 0) {
    notes.push(
      `This folder also has manifests of ${others.join(', ')}, so it cannot be applied as a whole.`
    );
  }
  return notes;
}

interface ManifestContextFieldProps {
  editor: UseManifestEditorResult;
  folderContexts: string[];
}

/**
 * The context of the manifest in the editor: the one it has until the user
 * chooses another, or none, which makes the Apply dialog ask for it.
 */
export function ManifestContextField({
  editor,
  folderContexts,
}: ManifestContextFieldProps) {
  const { clusters } = useClusterContext();
  const id = useId();
  const notesId = useId();
  const { context, movedFrom } = editor;
  // The list may not have them: they were deleted, or it could not be read.
  const unlisted = [...new Set([movedFrom, context])].filter(
    (name) => name && !clusters.includes(name)
  );

  return (
    <>
      <div className="form-group">
        <label htmlFor={id}>Context</label>
        <select
          id={id}
          value={context}
          // The field cuts a long one, such as those of EKS.
          title={context || undefined}
          onChange={(event) => editor.setContext(event.target.value)}
          aria-describedby={notesId}
        >
          <option value="">None: ask when it is applied</option>
          {unlisted.map((name) => (
            <option key={name} value={name}>
              {isContextGone(name, clusters)
                ? `${name} (not in the kubeconfig)`
                : name}
            </option>
          ))}
          {clusters.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div id={notesId} className="manifest-form__notes" role="status">
        {notesOn({ context, movedFrom, folderContexts, clusters }).map(
          (note) => (
            <p key={note}>{note}</p>
          )
        )}
      </div>
    </>
  );
}
