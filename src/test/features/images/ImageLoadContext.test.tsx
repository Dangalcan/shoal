import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as plainRender } from '@testing-library/react';
import { act, fireEvent, render, screen, waitFor, within } from '../../utils';
import { createMockElectronAPI } from '../../utils/mocks';
import { mockToast } from '../../mocks/toast-mock';
import { Clusters } from '../../../pages/Clusters';
import { useImageLoad } from '../../../features/images/ImageLoadContext';
import type {
  ImageLoad,
  ImageLoadOutcome,
  LocalClusterStatus,
} from '../../../types.d';
import type { Result } from '../../../types/result';

const IMAGES = [
  { name: 'api:dev', size: '80MB', created: '2 minutes ago' },
  { name: 'shop/web:latest', size: '1.2GB', created: '2 weeks ago' },
];

const LOAD: ImageLoad = {
  contextName: 'kind-dev',
  image: 'api:dev',
  step: 'saving',
  startedAt: 0,
  cancelling: false,
};

const running: LocalClusterStatus = { state: 'running', canStopAndStart: true };

let api: ReturnType<typeof createMockElectronAPI>;
/** Says to the page what the main process is loading. */
let emit: (load: ImageLoad | null) => void;
/** Ends the load that the page asked for. */
let answer: (result: Result<ImageLoadOutcome>) => Promise<void>;

function deployment(name: string, image: string, imagePullPolicy?: string) {
  return {
    metadata: {
      name,
      namespace: 'shop',
      creationTimestamp: '2026-12-29T10:00:00Z',
    },
    spec: {
      template: { spec: { containers: [{ name, image, imagePullPolicy }] } },
    },
  };
}

const deploymentsAre = (...data: ReturnType<typeof deployment>[]) =>
  vi.mocked(api.getResources).mockResolvedValue({ success: true, data });

const dialog = () => within(screen.getByRole('dialog'));
const button = (name: string) => dialog().getByRole('button', { name });

/** Opens the dialog from the card of a cluster. */
async function openDialog(context = 'kind-dev') {
  render(<Clusters />, { api });
  fireEvent.click(await screen.findByTitle(`Load image into ${context}`));
}

/** Chooses the first image and starts to load it. */
async function startLoad() {
  await openDialog();
  fireEvent.click(await screen.findByRole('radio', { name: /api:dev/ }));
  fireEvent.click(button('Load Image'));
}

describe('loading an image into a cluster', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    emit = () => {};
    api = createMockElectronAPI({
      getClusters: vi.fn().mockResolvedValue({
        success: true,
        data: ['kind-dev', 'kind-off', 'kind-half', 'k3d-dev', 'prod-eks'],
      }),
      getClusterStates: vi.fn().mockResolvedValue({
        success: true,
        data: {
          'kind-dev': running,
          'kind-off': { ...running, state: 'stopped' },
          'kind-half': { ...running, state: 'partial' },
          'k3d-dev': running,
        },
      }),
      getLocalImages: vi
        .fn()
        .mockResolvedValue({ success: true, data: IMAGES }),
      loadImage: vi.fn(
        () =>
          new Promise<Result<ImageLoadOutcome>>((resolve) => {
            answer = async (result) => act(async () => resolve(result));
          })
      ),
      onImageLoadChanged: vi.fn((callback) => {
        emit = (load) => act(() => callback(load));
        return () => {};
      }),
    });
    deploymentsAre();
  });

  afterEach(() => vi.useRealTimers());

  it('is offered on the kind and k3d clusters that run', async () => {
    render(<Clusters />, { api });
    await screen.findByTitle('Load image into kind-dev');
    expect(
      screen.getAllByTitle(/^Load image into/).map((button) => button.title)
    ).toEqual(['Load image into kind-dev', 'Load image into k3d-dev']);
  });

  it('loads one of the images of Docker', async () => {
    await openDialog();
    expect(button('Load Image')).toBeDisabled();
    const option = await screen.findByRole('radio', { name: /api:dev/ });
    expect(option.closest('label')).toHaveTextContent('80MB · 2 minutes ago');
    fireEvent.click(option);
    fireEvent.click(button('Load Image'));
    expect(api.loadImage).toHaveBeenCalledExactlyOnceWith(
      'kind-dev',
      'api:dev'
    );
    // At once, before the main process says that it has begun.
    expect(
      dialog().getByText('Loading "api:dev" into "kind-dev"')
    ).toBeInTheDocument();

    emit(null);
    await answer({ success: true, data: 'loaded' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockToast.success).toHaveBeenCalledWith(
      'Image "api:dev" loaded into "kind-dev".',
      expect.anything()
    );
    expect(api.getResources).toHaveBeenCalledWith({
      contextName: 'kind-dev',
      resourceType: 'deployments',
      namespace: 'all',
    });
  });

  it('finds an image by a part of its name', async () => {
    await openDialog();
    await screen.findByRole('radio', { name: /api:dev/ });
    const search = dialog().getByPlaceholderText('Search images');
    fireEvent.change(search, { target: { value: ' WEB' } });
    expect(dialog().getAllByRole('radio')).toHaveLength(1);
    fireEvent.change(search, { target: { value: 'nope' } });
    expect(
      dialog().getByText('No image matches the search.')
    ).toBeInTheDocument();
    fireEvent.click(dialog().getByRole('button', { name: /clear/i }));
    expect(dialog().getAllByRole('radio')).toHaveLength(2);
  });

  it('warns about latest, and loads it all the same', async () => {
    await openDialog();
    const warning = /Kubernetes asks a registry for an image tagged/;
    fireEvent.click(await screen.findByRole('radio', { name: /api:dev/ }));
    expect(dialog().queryByText(warning)).toBeNull();
    fireEvent.click(dialog().getByRole('radio', { name: /shop\/web/ }));
    expect(dialog().getByText(warning)).toBeInTheDocument();
    expect(button('Load Image')).toBeEnabled();
  });

  it('says when Docker has no images', async () => {
    vi.mocked(api.getLocalImages).mockResolvedValue({
      success: true,
      data: [],
    });
    await openDialog();
    expect(
      await screen.findByText(/^Docker has no images with a name/)
    ).toBeInTheDocument();
  });

  it('says why the images cannot be read, and reads them again', async () => {
    vi.mocked(api.getLocalImages).mockResolvedValueOnce({
      success: false,
      error: 'docker is not installed or not on the PATH',
    });
    await openDialog();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'docker is not installed or not on the PATH'
    );
    // The dialog says it. A toast would repeat it.
    expect(mockToast.error).not.toHaveBeenCalled();

    fireEvent.click(dialog().getByTitle('Refresh images'));
    await screen.findByRole('radio', { name: /api:dev/ });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says each step, and for how long', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(100_000);
    await startLoad();

    emit({ ...LOAD, startedAt: 95_000 });
    expect(
      dialog().getByText('Saving a temporary copy of the image...')
    ).toBeInTheDocument();
    expect(dialog().getByRole('timer')).toHaveTextContent('5 s');
    act(() => void vi.advanceTimersByTime(62_000));
    expect(dialog().getByRole('timer')).toHaveTextContent('1 min 7 s');

    emit({ ...LOAD, startedAt: 95_000, step: 'copying' });
    expect(
      dialog().getByText('Copying it into the nodes of the cluster...')
    ).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('goes on when its dialog closes, and holds the cluster', async () => {
    await startLoad();
    emit(LOAD);
    fireEvent.click(button('Close'));
    expect(screen.queryByRole('dialog')).toBeNull();

    expect(screen.getByTitle('Delete kind-dev')).toBeDisabled();
    expect(screen.getByTitle('Stop kind-dev')).toBeDisabled();
    expect(screen.getByTitle('Stop k3d-dev')).toBeEnabled();

    fireEvent.click(screen.getByTitle('Loading api:dev into kind-dev'));
    expect(
      dialog().getByText('Loading "api:dev" into "kind-dev"')
    ).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    emit(null);
    await answer({ success: true, data: 'loaded' });
    expect(screen.getByTitle('Delete kind-dev')).toBeEnabled();
  });

  it('is found again when the page opens halfway', async () => {
    vi.mocked(api.getImageLoad).mockResolvedValue({
      success: true,
      data: LOAD,
    });
    render(<Clusters />, { api });
    fireEvent.click(await screen.findByTitle('Loading api:dev into kind-dev'));
    expect(button('Cancel Load')).toBeEnabled();

    // Cancelled from here, the same image can be loaded again.
    emit(null);
    expect(await screen.findByRole('radio', { name: /api:dev/ })).toBeChecked();
  });

  it('is cancelled, and says that nothing was loaded', async () => {
    await startLoad();
    emit(LOAD);
    fireEvent.click(button('Cancel Load'));
    expect(api.cancelImageLoad).toHaveBeenCalledTimes(1);

    emit({ ...LOAD, cancelling: true });
    expect(
      dialog().getByText('Cancelling the load of "api:dev"')
    ).toBeInTheDocument();
    expect(button('Cancel Load')).toBeDisabled();

    emit(null);
    await answer({ success: true, data: 'cancelled' });
    expect(mockToast.info).toHaveBeenCalledWith(
      'The load of "api:dev" was cancelled.',
      expect.anything()
    );
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(api.getResources).not.toHaveBeenCalled();
    // To choose another one, or the same again.
    expect(await screen.findByRole('radio', { name: /api:dev/ })).toBeChecked();
  });

  it('says why it could not be cancelled', async () => {
    vi.mocked(api.cancelImageLoad).mockResolvedValue({
      success: false,
      error: 'No answer',
    });
    await startLoad();
    fireEvent.click(button('Cancel Load'));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        'Failed to cancel the load',
        expect.objectContaining({ description: 'No answer' })
      )
    );
  });

  it('reads the images again when it fails, and says why', async () => {
    await startLoad();
    emit(LOAD);
    vi.mocked(api.getLocalImages).mockResolvedValue({
      success: true,
      data: IMAGES.slice(1),
    });
    emit(null);
    await answer({
      success: false,
      error: 'Docker does not have the image "api:dev"',
    });

    expect(mockToast.error).toHaveBeenCalledWith(
      'Failed to load the image',
      expect.objectContaining({
        description: 'Docker does not have the image "api:dev"',
      })
    );
    await screen.findByRole('radio', { name: /shop\/web/ });
    expect(dialog().queryByRole('radio', { name: /api:dev/ })).toBeNull();
    expect(button('Load Image')).toBeDisabled();
  });

  describe('when Deployments use the image', () => {
    const load = async () => {
      await startLoad();
      await answer({ success: true, data: 'loaded' });
    };

    it('asks before it restarts them', async () => {
      deploymentsAre(
        deployment('api', 'api:dev'),
        deployment('jobs', 'docker.io/library/api:dev'),
        deployment('web', 'web:dev')
      );
      await load();
      expect(
        dialog()
          .getAllByRole('listitem')
          .map((item) => item.textContent)
      ).toEqual(['shop/api', 'shop/jobs']);
      expect(api.rolloutRestart).not.toHaveBeenCalled();

      fireEvent.click(button('Restart 2'));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() =>
        expect(mockToast.success).toHaveBeenLastCalledWith(
          'Restarted 2 Deployments. New pods take the place of the old ones.',
          expect.anything()
        )
      );
      expect(vi.mocked(api.rolloutRestart).mock.calls).toEqual(
        ['api', 'jobs'].map((resourceName) => [
          {
            contextName: 'kind-dev',
            resourceType: 'deployments',
            resourceName,
            namespace: 'shop',
          },
        ])
      );
    });

    it('leaves them alone when the answer is no', async () => {
      deploymentsAre(deployment('api', 'api:dev'));
      await load();
      fireEvent.click(button('Not Now'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(api.rolloutRestart).not.toHaveBeenCalled();
    });

    it('restarts the rest when one fails, and names the one that did', async () => {
      deploymentsAre(deployment('api', 'api:dev'), deployment('b', 'api:dev'));
      vi.mocked(api.rolloutRestart)
        .mockResolvedValueOnce({ success: false, error: 'not found' })
        .mockResolvedValueOnce({ success: true, data: undefined });
      await load();
      fireEvent.click(button('Restart 2'));
      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(
          'Failed to restart',
          expect.objectContaining({ description: 'api: not found' })
        )
      );
      expect(api.rolloutRestart).toHaveBeenCalledTimes(2);
    });

    it('sets apart the ones that ask a registry each time', async () => {
      deploymentsAre(
        deployment('api', 'api:dev'),
        deployment('always', 'api:dev', 'Always')
      );
      await load();
      expect(dialog().getAllByRole('listitem')).toHaveLength(2);
      fireEvent.click(button('Restart 1'));
      await waitFor(() =>
        expect(mockToast.success).toHaveBeenLastCalledWith(
          'Restarted 1 Deployment. New pods take the place of the old ones.',
          expect.anything()
        )
      );
      expect(api.rolloutRestart).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ resourceName: 'api' })
      );
    });

    it('offers no restart when none would use it', async () => {
      deploymentsAre(deployment('always', 'api:dev', 'Always'));
      await load();
      expect(dialog().queryByRole('button', { name: /^Restart/ })).toBeNull();
      fireEvent.click(button('Close'));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('says when they cannot be read', async () => {
      vi.mocked(api.getResources).mockResolvedValue({
        success: false,
        error: 'timed out',
      });
      await load();
      expect(mockToast.error).toHaveBeenCalledWith(
        'Failed to look for the Deployments of the image',
        expect.objectContaining({ description: 'timed out' })
      );
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('opens with an image chosen, when Docker has it', async () => {
    function Opener({ image }: { image: string }) {
      const { openImageLoader } = useImageLoad();
      return (
        <button onClick={() => openImageLoader('kind-dev', image)}>
          Open {image}
        </button>
      );
    }
    render(
      <>
        <Opener image="docker.io/library/api:dev" />
        <Opener image="cart:dev" />
      </>,
      { api }
    );

    fireEvent.click(screen.getByText('Open docker.io/library/api:dev'));
    const option = await screen.findByRole('radio', { name: /api:dev/ });
    expect(option).toBeChecked();
    // In sight, wherever it is in the list.
    expect(option).toHaveFocus();
    expect(screen.queryByText(/^Docker does not have/)).toBeNull();
    // Another one can be chosen.
    fireEvent.click(screen.getByRole('radio', { name: /shop\/web/ }));
    expect(screen.getByRole('radio', { name: /api:dev/ })).not.toBeChecked();

    fireEvent.click(screen.getByText('Open cart:dev'));
    expect(await screen.findByText(/^Docker does not have/)).toHaveTextContent(
      'Docker does not have cart:dev yet.'
    );
    expect(button('Load Image')).toBeDisabled();
  });

  it('needs its provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    function Lost() {
      useImageLoad();
      return null;
    }
    expect(() => plainRender(<Lost />)).toThrow(
      'useImageLoad must be used within an ImageLoadProvider'
    );
    vi.mocked(console.error).mockRestore();
  });
});
