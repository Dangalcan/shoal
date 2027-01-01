import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { errorToast } from '../../lib/error-toast';
import type { Manifest } from '../../types.d';
import type { ExampleTemplate } from './example-templates';
import type { Result } from '../../types/result';
import { asItIsNow } from './library-changes';

export interface ManifestForm {
  name: string;
  content: string;
}

export interface UseManifestEditorOptions {
  /** The library as it is now. */
  manifests: Manifest[];
  /** The context that a new manifest starts with; empty for none. */
  activeContext: string;
  /**
   * Stores the form, for the context it belongs to. `editingId` is null for a
   * new manifest.
   */
  save: (
    editingId: number | null,
    form: ManifestForm,
    context: string
  ) => Promise<Result<unknown>>;
  /** Called after a successful save. */
  onSaved: () => void | Promise<void>;
}

export interface UseManifestEditorResult {
  isOpen: boolean;
  /** Id of the manifest being edited; null when creating one. */
  editingId: number | null;
  form: ManifestForm;
  /** Field focused when the editor opens. */
  focusField: 'name' | 'content';
  setForm: (form: ManifestForm) => void;
  /** Where it belongs; empty for none. */
  context: string;
  /** The context it leaves when it is saved; empty when it stays. */
  movedFrom: string;
  setContext: (context: string) => void;
  /** Opens an empty editor. */
  create: () => void;
  edit: (manifest: Manifest) => void;
  /** Opens the editor on a copy of an example template. */
  useTemplate: (template: ExampleTemplate) => void;
  /** Closes the editor, or asks first when it has changes. */
  close: () => void;
  /** It is asking whether to lose the changes. */
  isAsking: boolean;
  keepEditing: () => void;
  /** Closes the editor and loses the changes. */
  discard: () => void;
  save: () => Promise<void>;
}

const EMPTY_FORM: ManifestForm = { name: '', content: '' };

/** Where the manifest in the editor belongs: only the user moves it. */
function useEditedContext(manifests: Manifest[], activeContext: string) {
  // The manifest that is edited; null for a new one.
  const [edited, setEdited] = useState<Manifest | null>(null);
  // The one it has now: saving the text does not take it back to another.
  const own = edited && asItIsNow(manifests, edited).cluster_context;
  // Null until the user chooses.
  const [chosen, setChosen] = useState<string | null>(null);
  const start = own ?? activeContext;
  const context = chosen ?? start;

  return {
    context,
    isChanged: context !== start,
    movedFrom: own && context !== own ? own : '',
    choose: setChosen,
    startFrom: (manifest: Manifest | null) => {
      setEdited(manifest);
      setChosen(null);
    },
  };
}

/** The create / edit manifest editor: its form, what it edits and saving. */
export function useManifestEditor({
  manifests,
  activeContext,
  save,
  onSaved,
}: UseManifestEditorOptions): UseManifestEditorResult {
  const [isOpen, setIsOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<ManifestForm>(EMPTY_FORM);
  const [openedWith, setOpenedWith] = useState<ManifestForm>(EMPTY_FORM);
  const where = useEditedContext(manifests, activeContext);
  const [isAsking, setIsAsking] = useState(false);
  const saving = useRef(false);
  // Uses autoFocus on mount: a delayed focus() call could fire after the
  // user (or a slow machine) had already moved to the other field and steal
  // the typing.
  const [focusField, setFocusField] = useState<'name' | 'content'>('name');

  const open = (
    nextForm: ManifestForm,
    edited: Manifest | null,
    field: 'name' | 'content'
  ) => {
    setForm(nextForm);
    setOpenedWith(nextForm);
    setEditingId(edited?.id ?? null);
    where.startFrom(edited);
    setFocusField(field);
    setIsOpen(true);
  };

  const discard = () => {
    setIsAsking(false);
    setIsOpen(false);
  };

  const close = () => {
    const changed =
      form.name !== openedWith.name ||
      form.content !== openedWith.content ||
      where.isChanged;
    if (changed) setIsAsking(true);
    else setIsOpen(false);
  };

  /** One at a time: a double click would store a new manifest twice. */
  const saveOnce = async () => {
    saving.current = true;
    try {
      return await save(editingId, form, where.context);
    } finally {
      saving.current = false;
    }
  };

  const handleSave = async () => {
    if (!form.name || !form.content || saving.current) return;

    const result = await saveOnce();

    if (result.success) {
      toast.success(
        editingId
          ? 'Manifest updated successfully'
          : 'Manifest saved successfully'
      );
      setForm(EMPTY_FORM);
      setEditingId(null);
      setIsOpen(false);
      await onSaved();
    } else {
      errorToast('Failed to save manifest', { description: result.error });
    }
  };

  return {
    isOpen,
    editingId,
    form,
    focusField,
    setForm,
    context: where.context,
    movedFrom: where.movedFrom,
    setContext: where.choose,
    create: () => open(EMPTY_FORM, null, 'name'),
    edit: (manifest) =>
      open(
        { name: manifest.name, content: manifest.content },
        manifest,
        'content'
      ),
    useTemplate: (template) =>
      open({ name: template.name, content: template.content }, null, 'content'),
    close,
    isAsking,
    keepEditing: () => setIsAsking(false),
    discard,
    save: handleSave,
  };
}
