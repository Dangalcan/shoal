import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { useMainState } from '../../hooks/useMainState';
import { handleAsyncOperation } from '../../lib/async-operation-handler';
import { handleError } from '../../lib/error-handler';
import { useApi } from '../../services/api-context';
import type { ImageLoad } from '../../types.d';
import { useClusterContext } from '../clusters/ClusterContext';
import { isSameImage } from './imageNames';
import { LoadImageModal } from './LoadImageModal';
import { RestartUsersModal } from './RestartUsersModal';
import { useImageUsers } from './useImageUsers';

interface ImageLoadContextValue {
  /**
   * The image that is being loaded, whichever the cluster. Only one is, at a
   * time, and it goes on when its dialog closes.
   */
  load: ImageLoad | null;
  /** It is a kind or k3d cluster in Docker, and it runs. */
  canLoadInto: (context: string) => boolean;
  /**
   * Opens the dialog to load an image into a cluster. With the name of an
   * image, that one is chosen if Docker has it. While an image is being loaded
   * the dialog shows that instead.
   */
  openImageLoader: (context: string, image?: string) => void;
}

const ImageLoadContext = createContext<ImageLoadContextValue | null>(null);

/** What the dialog was opened for. */
interface Target {
  context: string;
  image?: string;
}

const isFor = (target: Target, context: string, image: string) =>
  target.context === context &&
  (target.image === undefined || isSameImage(target.image, image));

/** Holds the dialogs too, so that they do not depend on the page. */
export function ImageLoadProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const { clusterStates } = useClusterContext();
  const load = useMainState(
    api.getImageLoad,
    api.onImageLoadChanged,
    'Failed to read the image being loaded'
  );
  const [target, setTarget] = useState<Target | null>(null);
  /**
   * The load this window asked for, until its answer comes. The main process
   * says that it has begun a moment later, and that it has ended a moment
   * before.
   */
  const [asked, setAsked] = useState<ImageLoad | null>(null);
  const { loaded, findUsers, restart, dismiss } = useImageUsers();

  const canLoadInto = useCallback(
    (context: string) => clusterStates[context]?.state === 'running',
    [clusterStates]
  );

  const openImageLoader = useCallback(
    (context: string, image?: string) => setTarget({ context, image }),
    []
  );

  const loadImage = async (context: string, image: string) => {
    setAsked({
      contextName: context,
      image,
      step: 'saving',
      startedAt: Date.now(),
      cancelling: false,
    });
    // No loading toast: the dialog shows more, and the toast would cover it.
    const result = await handleAsyncOperation(
      () => api.loadImage(context, image),
      {
        successMessage: `Image "${image}" loaded into "${context}".`,
        cancelledMessage: (outcome) =>
          outcome === 'cancelled'
            ? `The load of "${image}" was cancelled.`
            : null,
        errorTitle: 'Failed to load the image',
      }
    );
    setAsked(null);
    if (!result.success || result.data === 'cancelled') return;
    // Unless the dialog was opened again meanwhile, for something else.
    setTarget((now) => (now && isFor(now, context, image) ? null : now));
    await findUsers(context, image);
  };

  const cancelLoad = async () => {
    try {
      const result = await api.cancelImageLoad();
      if (!result.success) throw new Error(result.error);
    } catch (error: unknown) {
      handleError(error, 'Failed to cancel the load');
    }
  };

  const value = useMemo(
    () => ({ load, canLoadInto, openImageLoader }),
    [load, canLoadInto, openImageLoader]
  );

  return (
    <ImageLoadContext.Provider value={value}>
      {children}
      {target && (
        <LoadImageModal
          // Another cluster or another image starts from scratch.
          key={`${target.context} ${target.image}`}
          context={target.context}
          wanted={target.image}
          load={load ?? asked}
          onLoad={(image) => void loadImage(target.context, image)}
          onCancelLoad={() => void cancelLoad()}
          onClose={() => setTarget(null)}
        />
      )}
      {loaded && (
        <RestartUsersModal
          {...loaded}
          onRestart={(users) => void restart(users)}
          onClose={dismiss}
        />
      )}
    </ImageLoadContext.Provider>
  );
}

export function useImageLoad(): ImageLoadContextValue {
  const context = useContext(ImageLoadContext);
  if (!context) {
    throw new Error('useImageLoad must be used within an ImageLoadProvider');
  }
  return context;
}
