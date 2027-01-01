import { useRef } from 'react';
import { ConfirmModal } from '../components/modals/ConfirmModal';
import { ApplyFolderModal } from '../features/manifests/ApplyFolderModal';
import { ApplyManifestModal } from '../features/manifests/ApplyManifestModal';
import { FolderBreadcrumbs } from '../features/manifests/FolderBreadcrumbs';
import { FolderContextModal } from '../features/manifests/FolderContextModal';
import { ExampleTemplatesModal } from '../features/manifests/ExampleTemplatesModal';
import { ManifestEditorModal } from '../features/manifests/ManifestEditorModal';
import { DiscardChangesModal } from '../features/manifests/DiscardChangesModal';
import { MANIFEST_FILES } from '../features/manifests/manifest-file-import';
import { ManifestFolderDialogs } from '../features/manifests/ManifestFolderDialogs';
import { ManifestsHeader } from '../features/manifests/ManifestsHeader';
import { ManifestsGrid } from '../features/manifests/ManifestsGrid';
import { useManifestsPage } from '../features/manifests/useManifestsPage';
import type { FolderApply } from '../features/manifests/useFolderApply';
import type { FolderContext } from '../features/manifests/useFolderContext';
import type { ManifestApply } from '../features/manifests/useManifestActions';

interface ClusterDialogsProps {
  apply: ManifestApply;
  folderApply: FolderApply;
  folderContext: FolderContext;
}

/**
 * The dialogs that say to which cluster something goes, while open: Apply, of
 * a manifest or of a folder, and Change Context of a folder.
 */
function ClusterDialogs({
  apply,
  folderApply,
  folderContext,
}: ClusterDialogsProps) {
  return (
    <>
      {apply.target && (
        <ApplyManifestModal
          // Per manifest: the dialog starts from that manifest's last choice.
          key={apply.target.id}
          manifest={apply.target}
          recalled={apply.recalled}
          running={apply.running}
          onClose={apply.cancel}
          onApply={apply.confirm}
        />
      )}
      {folderApply.target && (
        <ApplyFolderModal
          // Per folder: the dialog starts from that folder's last choice.
          key={folderApply.target.id}
          folder={folderApply.target}
          manifests={folderApply.manifests}
          recalled={folderApply.recalled}
          running={folderApply.running}
          outcomes={folderApply.outcomes}
          onClose={folderApply.close}
          onApply={folderApply.confirm}
        />
      )}
      {folderContext.target && (
        <FolderContextModal
          folder={folderContext.target}
          inside={folderContext.inside}
          below={folderContext.below}
          running={folderContext.running}
          onClose={folderContext.close}
          onMove={folderContext.confirm}
        />
      )}
    </>
  );
}

export function Manifests() {
  const page = useManifestsPage();
  const { folders, folderDialogs, editor, importer, actions, folderApply } =
    page;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const openPicker = () => fileInputRef.current?.click();

  return (
    <div className="manifests-page">
      <input
        type="file"
        ref={fileInputRef}
        style={{ display: 'none' }}
        accept={MANIFEST_FILES}
        multiple
        onChange={importer.handleFileUpload}
      />
      <ManifestsHeader
        onNewFolder={folderDialogs.createFolder}
        onUpload={openPicker}
        onExamples={() => page.setIsExamplesOpen(true)}
        onNewManifest={editor.create}
      />

      <FolderBreadcrumbs
        breadcrumbs={folders.breadcrumbs}
        onNavigate={folders.openFolder}
        onDropManifest={folders.moveManifestToFolder}
        onDropFolder={folders.moveFolder}
        onApplyFolder={folderApply.request}
        onChangeContext={page.folderContext.request}
      />

      <ManifestEditorModal
        editor={editor}
        folderContexts={page.folderContexts}
      />
      <DiscardChangesModal editor={editor} />

      <ConfirmModal
        isOpen={!!actions.deletion.pendingId}
        onClose={actions.deletion.cancel}
        onConfirm={actions.deletion.confirm}
        title="Delete Manifest"
        message="Are you sure you want to delete this manifest? This action cannot be undone."
        confirmLabel="Delete Manifest"
        variant="danger"
      />

      <ClusterDialogs
        apply={actions.apply}
        folderApply={folderApply}
        folderContext={page.folderContext}
      />

      {page.isExamplesOpen && (
        <ExampleTemplatesModal
          onClose={() => page.setIsExamplesOpen(false)}
          onSelect={editor.useTemplate}
        />
      )}

      <ManifestFolderDialogs folders={folders} dialogs={folderDialogs} />

      <ManifestsGrid
        childFolders={folders.childFolders}
        folderItemCounts={page.folderItemCounts}
        manifests={page.visibleManifests}
        loading={page.loading && page.manifests.length === 0}
        error={page.loadError}
        onRetry={page.retryLoad}
        isEmpty={page.isEmpty}
        currentFolderId={folders.currentFolderId}
        importer={importer}
        onUploadClick={openPicker}
        applying={actions.applying}
        onApply={actions.apply.request}
        onEdit={editor.edit}
        onMoveManifest={folderDialogs.moveManifest}
        onDeleteManifest={actions.deletion.request}
        onOpenFolder={folders.openFolder}
        onRenameFolder={folderDialogs.renameFolder}
        onMoveFolder={folderDialogs.moveFolder}
        onDeleteFolder={folderDialogs.requestDeleteFolder}
        onDropManifest={folders.moveManifestToFolder}
        onDropFolder={folders.moveFolder}
      />
    </div>
  );
}

export default Manifests;
