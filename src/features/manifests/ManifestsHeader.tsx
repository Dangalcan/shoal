import { FileCode, Plus, Upload, FolderPlus, BookOpen } from 'lucide-react';

interface ManifestsHeaderProps {
  onNewFolder: () => void;
  onUpload: () => void;
  onExamples: () => void;
  onNewManifest: () => void;
}

/** Title and the four page actions of the manifest library. */
export function ManifestsHeader({
  onNewFolder,
  onUpload,
  onExamples,
  onNewManifest,
}: ManifestsHeaderProps) {
  return (
    <div className="manifests-header">
      <div className="manifests-header__title">
        <FileCode size={32} className="manifests-header__icon" />
        <div>
          <h1>Manifest Manager</h1>
          <p>Develop, store, and deploy Kubernetes YAMLs with ease.</p>
        </div>
      </div>
      <div className="manifests-header__actions">
        <button className="btn btn--secondary btn--md" onClick={onNewFolder}>
          <FolderPlus size={18} />
          <span>New Folder</span>
        </button>
        <button className="btn btn--secondary btn--md" onClick={onUpload}>
          <Upload size={18} />
          <span>Upload YAML</span>
        </button>
        <button className="btn btn--secondary btn--md" onClick={onExamples}>
          <BookOpen size={18} />
          <span>Examples</span>
        </button>
        <button className="btn btn--primary btn--md" onClick={onNewManifest}>
          <Plus size={18} />
          <span>New Manifest</span>
        </button>
      </div>
    </div>
  );
}
