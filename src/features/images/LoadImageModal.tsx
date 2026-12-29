import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, PackagePlus, RefreshCw } from 'lucide-react';
import { ProgressNotice } from '../../components/common/ProgressNotice';
import { BaseModal } from '../../components/modals/BaseModal';
import { Button, SearchInput, Spinner } from '../../components/ui';
import { useAsyncData } from '../../hooks/useAsyncData';
import { useApi } from '../../services/api-context';
import type { ImageLoad, LocalImage } from '../../types.d';
import { isReadyToLoad, isSameImage } from './imageNames';

/** What the dialog has in common while it asks and while it loads. */
const DIALOG = {
  isOpen: true,
  title: 'Load Image',
  icon: <PackagePlus size={20} />,
  className: 'load-image',
  maxWidth: '640px',
};

/** How long ago `since` was, second by second. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return (
    // A screen reader does not read each second.
    <span role="timer">
      {seconds < 60
        ? `${seconds} s`
        : `${Math.floor(seconds / 60)} min ${seconds % 60} s`}
    </span>
  );
}

const STEPS: Record<ImageLoad['step'], string> = {
  saving: 'Saving a temporary copy of the image...',
  copying: 'Copying it into the nodes of the cluster...',
};

function LoadProgress({ load }: { load: ImageLoad }) {
  const { image, contextName, step, startedAt, cancelling } = load;
  if (cancelling) {
    return (
      <ProgressNotice
        title={`Cancelling the load of "${image}"`}
        step="Deleting its temporary copy..."
      />
    );
  }
  return (
    <ProgressNotice
      title={`Loading "${image}" into "${contextName}"`}
      step={STEPS[step]}
      hint={
        <>
          <Elapsed since={startedAt} />. A large image can take minutes, and
          there is no way to know how much is left. You can close this and keep
          using Shoal.
        </>
      }
    />
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="load-image__notice">
      <AlertTriangle size={16} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

function ImageOption({
  image: { name, size, created },
  selected,
  onSelect,
}: {
  image: LocalImage;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <label className="load-image__option">
      <input
        type="radio"
        name="local-image"
        checked={selected}
        // The one chosen from the start can be far down the list.
        autoFocus={selected}
        onChange={onSelect}
      />
      <span className="load-image__name">{name}</span>
      <span className="load-image__detail">
        {size} · {created}
      </span>
    </label>
  );
}

interface ImagePickerProps {
  images: LocalImage[];
  /** The image it was opened for. */
  wanted?: string;
  selected: string | undefined;
  onSelect: (image: string) => void;
}

/** The images Docker has. None is typed: a name could be an option of a tool. */
function ImagePicker({ images, wanted, selected, onSelect }: ImagePickerProps) {
  const [query, setQuery] = useState('');
  const matches = ({ name }: LocalImage) =>
    name.toLowerCase().includes(query.trim().toLowerCase());
  // The chosen one stays in sight, since it is the one that would be loaded.
  const shown = images.filter(
    (image) => image.name === selected || matches(image)
  );
  const missing =
    wanted !== undefined &&
    !images.some(({ name }) => isSameImage(name, wanted));

  return (
    <>
      {missing && (
        <Notice>
          Docker does not have <code>{wanted}</code> yet. Build it (for example
          with <code>docker compose build</code>) and refresh the list.
        </Notice>
      )}
      {images.length === 0 ? (
        <p className="load-image__empty">
          Docker has no images with a name. Build one with{' '}
          <code>docker build -t my-app:dev .</code>
        </p>
      ) : (
        <>
          <SearchInput
            value={query}
            onChange={setQuery}
            onClear={() => setQuery('')}
            placeholder="Search images"
          />
          <div
            className="load-image__list"
            role="radiogroup"
            aria-label="Images of Docker"
          >
            {shown.map((image) => (
              <ImageOption
                key={image.name}
                image={image}
                selected={image.name === selected}
                onSelect={() => onSelect(image.name)}
              />
            ))}
            {!images.some(matches) && (
              <p className="load-image__empty">No image matches the search.</p>
            )}
          </div>
        </>
      )}
      {selected !== undefined && !isReadyToLoad(selected) && (
        <Notice>
          Kubernetes asks a registry for an image tagged <code>latest</code>{' '}
          each time a pod starts, so the cluster will not use this copy unless
          the pod sets <code>imagePullPolicy: IfNotPresent</code>. Give the
          image another tag, such as <code>dev</code>, and load that one.
        </Notice>
      )}
      <p className="load-image__hint">
        While it loads, Shoal keeps a temporary copy that can be as large as the
        image.
      </p>
    </>
  );
}

interface ChooseImageProps {
  context: string;
  wanted?: string;
  chosen: string | undefined;
  onChoose: (image: string) => void;
  onLoad: (image: string) => void;
  onClose: () => void;
}

/** Reads the images each time it appears: also after a load that failed. */
function ChooseImage({
  context,
  wanted,
  chosen,
  onChoose,
  onLoad,
  onClose,
}: ChooseImageProps) {
  const api = useApi();
  const {
    data: images,
    loading,
    error,
    refetch,
  } = useAsyncData({
    fetchFn: api.getLocalImages,
    // The dialog shows it.
    shouldReport: () => false,
  });
  // Only while Docker has it: the list may have changed since it was chosen.
  const selected = images?.find(({ name }) =>
    chosen !== undefined
      ? name === chosen
      : wanted !== undefined && isSameImage(name, wanted)
  )?.name;

  return (
    <BaseModal
      {...DIALOG}
      onClose={onClose}
      subtitle={context}
      headerActions={
        <Button
          variant="ghost"
          size="icon"
          onClick={() => void refetch()}
          loading={loading}
          icon={<RefreshCw size={18} />}
          title="Refresh images"
        />
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => selected !== undefined && onLoad(selected)}
            disabled={selected === undefined}
          >
            Load Image
          </Button>
        </>
      }
    >
      {error !== null && (
        <p className="load-image__empty" role="alert">
          Could not read the images of Docker. {error}
        </p>
      )}
      {error === null && images === null && (
        <Spinner size={24} label="Reading the images of Docker..." />
      )}
      {error === null && images !== null && (
        <ImagePicker
          images={images}
          wanted={wanted}
          selected={selected}
          onSelect={onChoose}
        />
      )}
    </BaseModal>
  );
}

export interface LoadImageModalProps {
  context: string;
  /** The image to choose, if Docker has it. */
  wanted?: string;
  /** The image that is being loaded, also when it is into another cluster. */
  load: ImageLoad | null;
  onLoad: (image: string) => void;
  onCancelLoad: () => void;
  onClose: () => void;
}

/** Chooses an image and loads it into a cluster, and shows how that goes. */
export function LoadImageModal({
  load,
  onCancelLoad,
  ...choice
}: LoadImageModalProps) {
  // Kept here for a load that fails: the image is still chosen after it.
  const [chosen, setChosen] = useState<string>();
  if (!load) {
    return <ChooseImage {...choice} chosen={chosen} onChoose={setChosen} />;
  }
  return (
    <BaseModal
      {...DIALOG}
      onClose={choice.onClose}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={onCancelLoad}
            disabled={load.cancelling}
          >
            Cancel Load
          </Button>
          <Button variant="secondary" onClick={choice.onClose}>
            Close
          </Button>
        </>
      }
    >
      <LoadProgress load={load} />
    </BaseModal>
  );
}
