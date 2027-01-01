import { Plus, Save, Edit2 } from 'lucide-react';
import { BaseModal } from '../../components/modals/BaseModal';
import { ManifestContextField } from './ManifestContextField';
import type { UseManifestEditorResult } from './useManifestEditor';

interface ManifestEditorModalProps {
  editor: UseManifestEditorResult;
  /** The contexts of the other manifests of the folder it is in. */
  folderContexts: string[];
}

/** The create / edit manifest dialog: a name, a context and the YAML text. */
export function ManifestEditorModal({
  editor,
  folderContexts,
}: ManifestEditorModalProps) {
  const { form, editingId, focusField } = editor;
  return (
    <BaseModal
      isOpen={editor.isOpen}
      onClose={editor.close}
      title={editingId ? 'Edit Manifest' : 'Create New Manifest'}
      icon={editingId ? <Edit2 size={20} /> : <Plus size={20} />}
      maxWidth="800px"
      footer={
        <>
          <button className="close-footer-button" onClick={editor.discard}>
            Cancel
          </button>
          <button
            className="btn btn--primary btn--md"
            onClick={editor.save}
            disabled={!form.name || !form.content}
          >
            <Save size={18} />
            <span>{editingId ? 'Update' : 'Save'} Manifest</span>
          </button>
        </>
      }
    >
      <div className="manifest-form">
        <div className="manifest-form__row">
          <div className="form-group">
            <label htmlFor="manifest-name">Name</label>
            <input
              id="manifest-name"
              type="text"
              autoFocus={focusField === 'name'}
              value={form.name}
              onChange={(e) =>
                editor.setForm({ ...form, name: e.target.value })
              }
              placeholder="e.g., Nginx Deployment"
            />
          </div>
          <ManifestContextField
            editor={editor}
            folderContexts={folderContexts}
          />
        </div>
        <div className="form-group">
          <label htmlFor="manifest-content">YAML Configuration</label>
          <div className="textarea-wrapper">
            <textarea
              id="manifest-content"
              autoFocus={focusField === 'content'}
              value={form.content}
              onChange={(e) =>
                editor.setForm({ ...form, content: e.target.value })
              }
              placeholder={`apiVersion: v1\nkind: Service\nmetadata:\n  name: my-service`}
              rows={12}
            />
          </div>
        </div>
      </div>
    </BaseModal>
  );
}
