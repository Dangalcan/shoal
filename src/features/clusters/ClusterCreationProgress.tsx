import { ProgressNotice } from '../../components/common/ProgressNotice';
import type { ClusterCreation } from '../../types.d';

/** Which step the cluster that is being created is at. */
export function ClusterCreationProgress({
  creation,
}: {
  creation: ClusterCreation;
}) {
  const { name, provider, step, downloading, cancelling } = creation;
  if (cancelling) {
    return (
      <ProgressNotice
        title={`Cancelling the creation of "${name}"`}
        step="Deleting what was made of it..."
      />
    );
  }
  return (
    <ProgressNotice
      title={`Creating the ${provider} cluster "${name}"`}
      step={step || `Starting ${provider}...`}
      hint={
        downloading &&
        `If the image is not on this computer yet, it is being downloaded. That can take several minutes, and ${provider} does not say how much is left.`
      }
    />
  );
}
