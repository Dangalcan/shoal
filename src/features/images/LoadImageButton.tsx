import { Loader2, PackagePlus } from 'lucide-react';
import { Button } from '../../components/ui';
import { useClusterContext } from '../clusters/ClusterContext';
import { useImageLoad } from './ImageLoadContext';

/** The button of a card that loads an image, when its cluster can take one. */
export function LoadImageButton({ context }: { context: string }) {
  const { changing, deleting } = useClusterContext();
  const { load, canLoadInto, openImageLoader } = useImageLoad();
  if (!canLoadInto(context)) return null;
  const loading = load?.contextName === context;
  return (
    <Button
      variant="ghost"
      size="icon"
      className="load-image-button"
      onClick={() =>
        // Still chosen, for a load that is cancelled or fails.
        openImageLoader(context, loading ? load.image : undefined)
      }
      disabled={context in changing || deleting === context}
      icon={
        // It can still be clicked: the dialog says how it goes.
        loading ? (
          <Loader2 className="animate-spin" size={20} />
        ) : (
          <PackagePlus size={20} />
        )
      }
      title={
        loading
          ? `Loading ${load.image} into ${context}`
          : `Load image into ${context}`
      }
    />
  );
}
