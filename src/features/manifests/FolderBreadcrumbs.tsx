import { useState } from 'react';
import { ArrowRightLeft, ChevronRight, Home, Play } from 'lucide-react';
import type { ManifestFolder } from '../../types.d';
import {
  FOLDER_DRAG_TYPE,
  MANIFEST_DRAG_TYPE,
  getDragPayload,
  hasDragType,
} from './manifest-dnd';

interface FolderBreadcrumbsProps {
  /** Path from root to the current folder. */
  breadcrumbs: ManifestFolder[];
  onNavigate: (folderId: number | null) => void;
  onDropManifest: (manifestId: number, targetFolderId: number | null) => void;
  onDropFolder: (folderId: number, targetFolderId: number | null) => void;
  /** Applies the manifests of the folder being shown, after asking where. */
  onApplyFolder: (folder: ManifestFolder) => void;
  /** Moves those manifests to another context, after asking to which. */
  onChangeContext: (folder: ManifestFolder) => void;
}

interface CrumbProps {
  label: React.ReactNode;
  title: string;
  targetFolderId: number | null;
  isCurrent: boolean;
  onNavigate: FolderBreadcrumbsProps['onNavigate'];
  onDropManifest: FolderBreadcrumbsProps['onDropManifest'];
  onDropFolder: FolderBreadcrumbsProps['onDropFolder'];
}

function Crumb({
  label,
  title,
  targetFolderId,
  isCurrent,
  onNavigate,
  onDropManifest,
  onDropFolder,
}: CrumbProps) {
  const [isDragOver, setIsDragOver] = useState(false);

  const acceptsDrag = (e: React.DragEvent) =>
    hasDragType(e, MANIFEST_DRAG_TYPE) || hasDragType(e, FOLDER_DRAG_TYPE);

  return (
    <button
      className={`folder-breadcrumbs__crumb ${
        isCurrent ? 'folder-breadcrumbs__crumb--current' : ''
      } ${isDragOver ? 'folder-breadcrumbs__crumb--drag-over' : ''}`}
      title={title}
      onClick={() => onNavigate(targetFolderId)}
      onDragOver={(e) => {
        if (!acceptsDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        if (!acceptsDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(false);
        const manifestId = getDragPayload(e, MANIFEST_DRAG_TYPE);
        if (manifestId !== null) {
          onDropManifest(manifestId, targetFolderId);
          return;
        }
        const folderId = getDragPayload(e, FOLDER_DRAG_TYPE);
        if (folderId !== null) {
          onDropFolder(folderId, targetFolderId);
        }
      }}
    >
      {label}
    </button>
  );
}

export function FolderBreadcrumbs({
  breadcrumbs,
  onNavigate,
  onDropManifest,
  onDropFolder,
  onApplyFolder,
  onChangeContext,
}: FolderBreadcrumbsProps) {
  const current = breadcrumbs[breadcrumbs.length - 1];
  return (
    <div className="folder-breadcrumbs">
      <nav className="folder-breadcrumbs__path" aria-label="Folder navigation">
        <Crumbs
          breadcrumbs={breadcrumbs}
          onNavigate={onNavigate}
          onDropManifest={onDropManifest}
          onDropFolder={onDropFolder}
        />
      </nav>
      {/* The root is not a folder: there the manifests are applied one by one. */}
      {current && (
        <>
          <button
            type="button"
            className="folder-breadcrumbs__context"
            title="Move every manifest of this folder to another context"
            onClick={() => onChangeContext(current)}
          >
            <ArrowRightLeft size={14} />
            <span>Change context</span>
          </button>
          <button
            type="button"
            className="folder-breadcrumbs__apply"
            title="Apply every manifest of this folder to its cluster"
            onClick={() => onApplyFolder(current)}
          >
            <Play size={14} />
            <span>Apply folder</span>
          </button>
        </>
      )}
    </div>
  );
}

type CrumbsProps = Omit<
  FolderBreadcrumbsProps,
  'onApplyFolder' | 'onChangeContext'
>;

/** The path: the root, then every folder down to the one being shown. */
function Crumbs({
  breadcrumbs,
  onNavigate,
  onDropManifest,
  onDropFolder,
}: CrumbsProps) {
  return (
    <>
      <Crumb
        label={
          <>
            <Home size={14} />
            <span>All Manifests</span>
          </>
        }
        title="All Manifests"
        targetFolderId={null}
        isCurrent={breadcrumbs.length === 0}
        onNavigate={onNavigate}
        onDropManifest={onDropManifest}
        onDropFolder={onDropFolder}
      />
      {breadcrumbs.map((folder, index) => (
        <span key={folder.id} className="folder-breadcrumbs__segment">
          <ChevronRight size={14} className="folder-breadcrumbs__separator" />
          <Crumb
            label={<span>{folder.name}</span>}
            title={folder.name}
            targetFolderId={folder.id}
            isCurrent={index === breadcrumbs.length - 1}
            onNavigate={onNavigate}
            onDropManifest={onDropManifest}
            onDropFolder={onDropFolder}
          />
        </span>
      ))}
    </>
  );
}
