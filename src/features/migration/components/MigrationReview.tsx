import { AlertTriangle, Download, Loader2 } from 'lucide-react';
import { FailuresBox } from './FailuresBox';
import { JobVariableFilesBox } from './JobVariableFilesBox';
import type { JobVariableFilesControl } from './JobVariableFilesBox';
import { ManifestEditor } from './ManifestEditor';
import { VariableValuesBox } from './VariableValuesBox';
import type { VariableValuesControl } from './VariableValuesBox';
import { WarningsPanel } from './WarningsPanel';
import { Button } from '../../../components/ui';
import { isReadyToLoad } from '../../images/imageNames';
import type { MigrationConversion, NomadConversion } from '../../../types';

export interface MigrationReviewProps {
  /** The files that were converted, as picked in the dialog. */
  filePaths: string[];
  conversion: MigrationConversion;
  currentContext: string | null;
  projectName: string;
  /** Folder name used when the field is left empty. */
  defaultProjectName: string;
  importing: boolean;
  onProjectNameChange: (value: string) => void;
  onUpdateManifest: (index: number, content: string) => void;
  onRemoveManifest: (index: number) => void;
  onImport: () => void;
  onReset: () => void;
  /** Opens the page that explains the warnings of a converter. */
  onOpenWarningDocs: () => void;
  /** The values typed for the variables that files left out lack. */
  variableValues: VariableValuesControl;
  /** The variable files of the jobs. */
  variableFiles: JobVariableFilesControl;
  /** Loads an image into the current cluster. Null when it cannot take one. */
  onLoadImage: ((image: string) => void) | null;
}

function WarningsBox({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="migration-page__warnings migration-page__warnings--kompose">
      <p className="migration-page__warnings-title">
        <AlertTriangle size={14} />
        kompose warnings
      </p>
      <ul>
        {warnings.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
    </div>
  );
}

function ImageList({ images }: { images: string[] }) {
  return (
    <ul>
      {images.map((image) => (
        <li key={image}>
          <code>{image}</code>
        </li>
      ))}
    </ul>
  );
}

/** The images that can be loaded, with the button that does it. */
function ReadyImages({
  images,
  currentContext,
  onLoadImage,
}: { images: string[] } & Pick<
  MigrationReviewProps,
  'currentContext' | 'onLoadImage'
>) {
  if (!onLoadImage) {
    return (
      <>
        <p className="migration-page__warnings-text">Ready to load:</p>
        <ImageList images={images} />
      </>
    );
  }
  return (
    <>
      <p className="migration-page__warnings-text">
        Ready to load into <code>{currentContext}</code>, once they are built:
      </p>
      <ul className="migration-page__loadable-images">
        {images.map((image) => (
          <li key={image}>
            <code>{image}</code>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onLoadImage(image)}
              aria-label={`Load ${image}`}
            >
              Load
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The images a cluster cannot pull, and what each of them still needs. */
function LocalImagesBox({
  images,
  ...target
}: { images: string[] } & Pick<
  MigrationReviewProps,
  'currentContext' | 'onLoadImage'
>) {
  if (images.length === 0) return null;
  const ready = images.filter(isReadyToLoad);
  const notReady = images.filter((image) => !isReadyToLoad(image));
  return (
    <div className="migration-page__warnings migration-page__warnings--images">
      <p className="migration-page__warnings-title">
        <AlertTriangle size={14} />
        Locally built images
      </p>
      <p className="migration-page__warnings-text">
        These images come from <code>build:</code> sections, so your cluster
        cannot pull them. Build them, then load them (
        <code>kind load docker-image &lt;image&gt; --name &lt;cluster&gt;</code>
        ,{' '}
        <code>
          k3d image import &lt;image&gt; -c &lt;cluster&gt; --mode direct
        </code>{' '}
        or <code>minikube image load &lt;image&gt;</code>) or push them to a
        registry.
      </p>
      {ready.length > 0 && <ReadyImages images={ready} {...target} />}
      {notReady.length > 0 && (
        <>
          <p className="migration-page__warnings-text">
            Not ready to load: the cluster would still ask a registry for these.
            Give their services an <code>image:</code> with a tag other than{' '}
            <code>latest</code> in the compose file (for example{' '}
            <code>image: shop-api:dev</code>), build and load them under that
            name, and convert the file again:
          </p>
          <ImageList images={notReady} />
        </>
      )}
    </div>
  );
}

/** What was converted: the file of a compose project, or the jobs of Nomad. */
function Summary({
  filePaths,
  conversion,
}: Pick<MigrationReviewProps, 'filePaths' | 'conversion'>) {
  const resources = `${conversion.manifests.length} Kubernetes resources`;
  if (conversion.source === 'compose') {
    return (
      <p className="migration-page__review-source">
        Converted <code>{filePaths.join(', ')}</code> into {resources}.
      </p>
    );
  }
  const { jobs } = conversion;
  if (jobs.length === 0) {
    return (
      <p className="migration-page__review-source">
        No job could be converted yet.
      </p>
    );
  }
  return (
    <p className="migration-page__review-source">
      Converted {jobs.length === 1 ? 'the job' : `${jobs.length} jobs`}{' '}
      {jobs.map((job, index) => (
        <span key={`${job.fileName}-${job.id}`}>
          {index > 0 && ', '}
          <code title={job.fileName}>{job.id}</code>
        </span>
      ))}{' '}
      into {resources}
      <ValueSources conversion={conversion} />.
    </p>
  );
}

/** Names in `code`, with commas between them. */
function CodeList({ names }: { names: string[] }) {
  return (
    <>
      {names.map((name, index) => (
        <span key={name}>
          {index > 0 && ', '}
          <code>{name}</code>
        </span>
      ))}
    </>
  );
}

/** Where the variables of the jobs took their values, when they have any. */
function ValueSources({ conversion }: { conversion: NomadConversion }) {
  const { variableFiles, typedVariables } = conversion;
  if (variableFiles.length === 0 && typedVariables.length === 0) return null;
  return (
    <>
      , with{' '}
      {variableFiles.length > 0 && (
        <>
          the values of <CodeList names={variableFiles} />
        </>
      )}
      {variableFiles.length > 0 && typedVariables.length > 0 && ' and '}
      {typedVariables.length > 0 && (
        <>
          the values typed for <CodeList names={typedVariables} />
        </>
      )}
    </>
  );
}

type ImportFormProps = Pick<
  MigrationReviewProps,
  | 'currentContext'
  | 'projectName'
  | 'defaultProjectName'
  | 'importing'
  | 'onProjectNameChange'
  | 'onImport'
  | 'onReset'
> & { manifestCount: number };

/**
 * Where the manifests go, and the buttons. With no manifest there is nothing
 * to import: only the way back is left.
 */
function ImportForm({
  manifestCount,
  currentContext,
  projectName,
  defaultProjectName,
  importing,
  onProjectNameChange,
  onImport,
  onReset,
}: ImportFormProps) {
  const startOver = (
    <Button variant="secondary" onClick={onReset} disabled={importing}>
      Start over
    </Button>
  );
  if (manifestCount === 0) {
    return (
      <div className="migration-page__import">
        <div className="migration-page__actions">{startOver}</div>
      </div>
    );
  }
  return (
    <div className="migration-page__import">
      <div className="migration-page__field">
        <label
          className="migration-page__label"
          htmlFor="migration-project-name"
        >
          Manifest folder name
        </label>
        <input
          id="migration-project-name"
          className="migration-page__input"
          value={projectName}
          onChange={(event) => onProjectNameChange(event.target.value)}
          placeholder={defaultProjectName}
          maxLength={100}
        />
      </div>
      <p className="migration-page__hint">
        Manifests are saved for context <code>{currentContext ?? '...'}</code>{' '}
        and can be applied from the Manifests page.
      </p>
      <div className="migration-page__actions">
        {startOver}
        <Button onClick={onImport} disabled={importing}>
          {importing ? (
            <Loader2 size={14} className="icon-spin" />
          ) : (
            <Download size={14} />
          )}
          Import {manifestCount} manifests
        </Button>
      </div>
    </div>
  );
}

/** How many warnings of a Nomad conversion are about each manifest. */
function countByManifest(conversion: NomadConversion): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { manifest } of conversion.warnings) {
    if (manifest) counts.set(manifest, (counts.get(manifest) ?? 0) + 1);
  }
  return counts;
}

/**
 * Review step: what the converter says about the conversion, the generated
 * manifests, and the import form.
 */
export function MigrationReview({
  filePaths,
  conversion,
  currentContext,
  projectName,
  defaultProjectName,
  importing,
  onProjectNameChange,
  onUpdateManifest,
  onRemoveManifest,
  onImport,
  onReset,
  onOpenWarningDocs,
  variableValues,
  variableFiles,
  onLoadImage,
}: MigrationReviewProps) {
  const warningCounts =
    conversion.source === 'nomad' ? countByManifest(conversion) : undefined;

  return (
    <div className="migration-page__review">
      <div className="migration-page__review-summary">
        <Summary filePaths={filePaths} conversion={conversion} />
      </div>

      {conversion.source === 'compose' ? (
        <>
          <WarningsBox warnings={conversion.warnings} />
          <LocalImagesBox
            images={conversion.locallyBuiltImages}
            currentContext={currentContext}
            onLoadImage={onLoadImage}
          />
        </>
      ) : (
        <>
          <FailuresBox failures={conversion.failures} />
          <JobVariableFilesBox
            filePaths={filePaths}
            failures={conversion.failures}
            hasManifests={conversion.manifests.length > 0}
            converting={variableValues.converting}
            onConvertAgain={variableValues.onConvertAgain}
            {...variableFiles}
          />
          <VariableValuesBox
            failures={conversion.failures}
            hasManifests={conversion.manifests.length > 0}
            {...variableValues}
          />
          <WarningsPanel
            warnings={conversion.warnings}
            onOpenDocs={onOpenWarningDocs}
          />
        </>
      )}

      <div className="migration-page__manifest-list">
        {conversion.manifests.map((manifest, index) => (
          <ManifestEditor
            key={`${manifest.fileName}-${index}`}
            manifest={manifest}
            index={index}
            onChange={onUpdateManifest}
            onRemove={onRemoveManifest}
            canRemove={conversion.manifests.length > 1}
            warningCount={warningCounts?.get(manifest.fileName)}
          />
        ))}
      </div>

      <ImportForm
        manifestCount={conversion.manifests.length}
        currentContext={currentContext}
        projectName={projectName}
        defaultProjectName={defaultProjectName}
        importing={importing}
        onProjectNameChange={onProjectNameChange}
        onImport={onImport}
        onReset={onReset}
      />
    </div>
  );
}
