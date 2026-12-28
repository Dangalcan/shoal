import { Loader2 } from 'lucide-react';
import type { ClusterCreation } from '../../types.d';

/** Which step the cluster that is being created is at. */
export function ClusterCreationProgress({
  creation,
}: {
  creation: ClusterCreation;
}) {
  const { name, provider, step, downloading, cancelling } = creation;
  return (
    <div className="creation-progress" role="status">
      <Loader2 size={20} className="creation-progress__icon" />
      <div>
        <p className="creation-progress__title">
          {cancelling
            ? `Cancelling the creation of "${name}"`
            : `Creating the ${provider} cluster "${name}"`}
        </p>
        <p className="creation-progress__step">
          {cancelling
            ? 'Deleting what was made of it...'
            : step || `Starting ${provider}...`}
        </p>
        {downloading && !cancelling && (
          <p className="creation-progress__hint">
            If the image is not on this computer yet, it is being downloaded.
            That can take several minutes, and {provider} does not say how much
            is left.
          </p>
        )}
      </div>
    </div>
  );
}
