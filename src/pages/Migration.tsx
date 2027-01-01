import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Container } from 'lucide-react';
import { Button, LoadingState, PageHeader } from '../components/ui';
import { useApi } from '../services/api-context';
import { useToolStatus } from '../hooks/useToolStatus';
import { useClusterContext } from '../features/clusters/ClusterContext';
import { useImageLoad } from '../features/images/ImageLoadContext';
import { useMigration } from '../features/migration/useMigration';
import type { UseMigrationResult } from '../features/migration/useMigration';
import type { JobVariableFilesControl } from '../features/migration/components/JobVariableFilesBox';
import type { VariableValuesControl } from '../features/migration/components/VariableValuesBox';
import {
  MIGRATION_SOURCES,
  NOMAD_WARNINGS_URL,
} from '../features/migration/sources';
import { MigrationReview } from '../features/migration/components/MigrationReview';
import { MigrationToolNotice } from '../features/migration/components/MigrationToolNotice';
import { SelectStep } from '../features/migration/components/SelectStep';
import { SourcePicker } from '../features/migration/components/SourcePicker';
import type { MigrationSource } from '../types';

function DoneStep({
  onReset,
  onOpenManifests,
}: {
  onReset: () => void;
  onOpenManifests: () => void;
}) {
  return (
    <div className="migration-page__done">
      <CheckCircle2 size={48} className="migration-page__done-icon" />
      <p className="migration-page__done-title">Migration imported</p>
      <p className="migration-page__done-subtitle">
        Review and apply the manifests from the Manifests page whenever you are
        ready.
      </p>
      <div className="migration-page__actions">
        <Button variant="secondary" onClick={onReset}>
          Migrate another project
        </Button>
        <Button onClick={onOpenManifests}>Open Manifests</Button>
      </div>
    </div>
  );
}

/** What the review needs to ask for the values of variables. */
const valuesControlOf = (
  migration: UseMigrationResult
): VariableValuesControl => ({
  values: migration.variableValues,
  onChange: migration.setVariableValue,
  onConvertAgain: migration.convertAgain,
  converting: migration.converting,
});

const filesControlOf = (migration: UseMigrationResult) => ({
  filePaths: migration.variableFilePaths,
  onAdd: migration.selectVariableFiles,
  onClear: migration.clearVariableFiles,
});

const jobFilesControlOf = (
  migration: UseMigrationResult
): JobVariableFilesControl => ({
  shared: filesControlOf(migration),
  own: migration.ownVariableFilePaths,
  onAddOwn: migration.selectOwnVariableFiles,
  onClearOwn: migration.clearOwnVariableFiles,
  changed: migration.variableFilesChanged,
});

/** Loads an image into the cluster of `context`, or null when it cannot. */
function useLoadInto(context: string | null) {
  const { refreshClusterStates } = useClusterContext();
  const { canLoadInto, openImageLoader } = useImageLoad();

  // The cluster may have been stopped or started since Shoal opened.
  useEffect(() => {
    void refreshClusterStates();
  }, [refreshClusterStates]);

  return context !== null && canLoadInto(context)
    ? (image: string) => openImageLoader(context, image)
    : null;
}

export function Migration() {
  const api = useApi();
  const navigate = useNavigate();
  const [source, setSource] = useState<MigrationSource>('compose');
  const { tool, installUrl, toolRequired, defaultFolderName, variableFiles } =
    MIGRATION_SOURCES[source];
  const toolStatus = useToolStatus(tool);
  const migration = useMigration(source);
  const onLoadImage = useLoadInto(migration.currentContext);
  const [projectName, setProjectName] = useState('');

  const { step, conversion } = migration;
  // A source that only needs its tool for some files can start without it.
  const canSelect =
    !toolRequired ||
    (!toolStatus.checking && toolStatus.status?.installed === true);

  return (
    <div className="migration-page">
      <PageHeader
        compact
        icon={<Container size={18} />}
        title={
          <span className="migration-page__title-text">
            Migrate to Kubernetes
          </span>
        }
      />

      <div className="migration-page__body">
        {step === 'select' && (
          <>
            <SourcePicker
              value={source}
              onChange={setSource}
              disabled={migration.converting}
            />

            {toolRequired && toolStatus.checking && (
              <LoadingState label={`Checking for ${tool}...`} />
            )}

            {toolStatus.missing && (
              <MigrationToolNotice
                source={source}
                onOpenInstallDocs={() => api.openExternal(installUrl)}
                onRecheck={toolStatus.recheck}
              />
            )}

            {canSelect && (
              <SelectStep
                source={source}
                converting={migration.converting}
                onSelect={migration.selectAndConvert}
                variableFiles={
                  variableFiles ? filesControlOf(migration) : undefined
                }
              />
            )}
          </>
        )}

        {step === 'review' && conversion && (
          <MigrationReview
            filePaths={migration.filePaths}
            conversion={conversion}
            currentContext={migration.currentContext}
            projectName={projectName}
            importing={migration.importing}
            onProjectNameChange={setProjectName}
            onUpdateManifest={migration.updateManifest}
            onRemoveManifest={migration.removeManifest}
            defaultProjectName={defaultFolderName}
            onImport={() =>
              migration.importManifests(projectName.trim() || defaultFolderName)
            }
            onReset={migration.reset}
            onOpenWarningDocs={() => api.openExternal(NOMAD_WARNINGS_URL)}
            variableValues={valuesControlOf(migration)}
            variableFiles={jobFilesControlOf(migration)}
            onLoadImage={onLoadImage}
          />
        )}

        {step === 'done' && (
          <DoneStep
            onReset={migration.reset}
            onOpenManifests={() => navigate('/manifests')}
          />
        )}
      </div>
    </div>
  );
}
