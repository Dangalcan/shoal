import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as plainRender } from '@testing-library/react';
import {
  act,
  fireEvent,
  renderInApp,
  screen,
  waitFor,
  within,
} from '../../utils';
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

function workload(name: string, image: string, imagePullPolicy?: string) {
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

/** What the cluster has, by type. */
const clusterHas = (
  workloads: Partial<Record<string, ReturnType<typeof workload>[]>>
) =>
  vi.mocked(api.getResources).mockImplementation(async ({ resourceType }) => ({
    success: true,
    data: JSON.stringify(workloads[resourceType] ?? []),
  }));

const dialog = () => within(screen.getByRole('dialog'));
const button = (name: string) => dialog().getByRole('button', { name });

/** Opens the dialog from the card of a cluster, with what Docker answers. */
async function openDialog(context = 'kind-dev') {
  await renderInApp(<Clusters />, { api });
  const open = await screen.findByTitle(`Load image into ${context}`);
  await act(async () => fireEvent.click(open));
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
    clusterHas({});
  });

  afterEach(() => vi.useRealTimers());

  it('is offered on the kind and k3d clusters that run', async () => {
    await renderInApp(<Clusters />, { api });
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
    expect(vi.mocked(api.getResources).mock.calls).toEqual(
      ['deployments', 'statefulsets', 'daemonsets'].map((resourceType) => [
        { contextName: 'kind-dev', resourceType, namespace: 'all' },
      ])
    );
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

  it('keeps the chosen image in sight, and the focus in the search', async () => {
    await openDialog();
    fireEvent.click(await screen.findByRole('radio', { name: /api:dev/ }));
    const search = dialog().getByPlaceholderText('Search images');
    search.focus();
    const chosenAnd = (text: string) => {
      fireEvent.change(search, { target: { value: text } });
      expect(dialog().getByRole('radio', { name: /api:dev/ })).toBeChecked();
      expect(search).toHaveFocus();
      return dialog().getAllByRole('radio').length;
    };
    expect(chosenAnd('web')).toBe(2);
    expect(chosenAnd('nope')).toBe(1);
    expect(
      dialog().getByText('No image matches the search.')
    ).toBeInTheDocument();
    expect(chosenAnd('')).toBe(2);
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

  it('can be cancelled when Docker no longer says how the cluster is', async () => {
    vi.mocked(api.getImageLoad).mockResolvedValue({
      success: true,
      data: LOAD,
    });
    vi.mocked(api.getClusterStates).mockResolvedValue({
      success: true,
      data: {},
    });
    await renderInApp(<Clusters />, { api });
    fireEvent.click(await screen.findByTitle('Loading api:dev into kind-dev'));
    fireEvent.click(button('Cancel Load'));
    expect(api.cancelImageLoad).toHaveBeenCalledTimes(1);
    expect(screen.queryByTitle(/^Load image into/)).toBeNull();
  });

  it('leaves the dialog that was opened for another cluster', async () => {
    await startLoad();
    emit(LOAD);
    fireEvent.click(button('Close'));
    fireEvent.click(screen.getByTitle('Load image into k3d-dev'));
    expect(
      dialog().getByText('Loading "api:dev" into "kind-dev"')
    ).toBeInTheDocument();

    emit(null);
    await answer({ success: true, data: 'loaded' });
    expect(dialog().getByText('k3d-dev')).toBeInTheDocument();
    await screen.findByRole('radio', { name: /api:dev/ });
    expect(button('Load Image')).toBeDisabled();
  });

  it('is found again when the page opens halfway', async () => {
    vi.mocked(api.getImageLoad).mockResolvedValue({
      success: true,
      data: LOAD,
    });
    await renderInApp(<Clusters />, { api });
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

  describe('when workloads use the image', () => {
    const load = async () => {
      await startLoad();
      await answer({ success: true, data: 'loaded' });
    };

    it('asks before it restarts them', async () => {
      clusterHas({
        deployments: [workload('api', 'api:dev'), workload('web', 'web:dev')],
        statefulsets: [workload('api', 'docker.io/library/api:dev')],
        daemonsets: [workload('agent', 'api:dev')],
      });
      await load();
      expect(
        dialog()
          .getAllByRole('listitem')
          .map((item) => item.textContent)
      ).toEqual([
        'Deployment shop/api',
        'StatefulSet shop/api',
        'DaemonSet shop/agent',
      ]);
      expect(api.rolloutRestart).not.toHaveBeenCalled();

      fireEvent.click(button('Restart 3'));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() =>
        expect(mockToast.success).toHaveBeenLastCalledWith(
          'Restarted 3 workloads. New pods take the place of the old ones.',
          expect.anything()
        )
      );
      expect(vi.mocked(api.rolloutRestart).mock.calls).toEqual(
        [
          ['deployments', 'api'],
          ['statefulsets', 'api'],
          ['daemonsets', 'agent'],
        ].map(([resourceType, resourceName]) => [
          {
            contextName: 'kind-dev',
            resourceType,
            resourceName,
            namespace: 'shop',
          },
        ])
      );
    });

    it('leaves them alone when the answer is no', async () => {
      clusterHas({ deployments: [workload('api', 'api:dev')] });
      await load();
      fireEvent.click(button('Not Now'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(api.rolloutRestart).not.toHaveBeenCalled();
    });

    it('restarts the rest when one fails, and names the one that did', async () => {
      clusterHas({
        deployments: [workload('api', 'api:dev')],
        statefulsets: [workload('b', 'api:dev')],
      });
      vi.mocked(api.rolloutRestart)
        .mockResolvedValueOnce({ success: false, error: 'not found' })
        .mockResolvedValueOnce({ success: true, data: undefined });
      await load();
      fireEvent.click(button('Restart 2'));
      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(
          'Failed to restart',
          expect.objectContaining({ description: 'Deployment api: not found' })
        )
      );
      expect(api.rolloutRestart).toHaveBeenCalledTimes(2);
    });

    it('sets apart the ones that a restart does not change', async () => {
      const manual = workload('manual', 'api:dev');
      Object.assign(manual.spec, { updateStrategy: { type: 'OnDelete' } });
      clusterHas({
        deployments: [
          workload('always', 'api:dev', 'Always'),
          workload('api', 'api:dev'),
        ],
        daemonsets: [manual],
      });
      await load();
      expect(
        dialog()
          .getAllByRole('list')
          .map((list) => [
            list.previousElementSibling?.textContent,
            list.textContent,
          ])
      ).toEqual([
        [
          'api:dev is loaded. The pods of these keep the image they started with until they are restarted:',
          'Deployment shop/api',
        ],
        [
          'A restart does not replace the pods of these (updateStrategy: OnDelete). Delete their pods to use the image that was loaded:',
          'DaemonSet shop/manual',
        ],
        [
          'These ask a registry for api:dev each time a pod starts (imagePullPolicy: Always), so they do not use the one that was loaded:',
          'Deployment shop/always',
        ],
      ]);
      fireEvent.click(button('Restart 1'));
      await waitFor(() =>
        expect(mockToast.success).toHaveBeenLastCalledWith(
          'Restarted 1 workload. New pods take the place of the old ones.',
          expect.anything()
        )
      );
      expect(api.rolloutRestart).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ resourceName: 'api' })
      );
    });

    it('offers no restart when none would use it', async () => {
      clusterHas({ deployments: [workload('always', 'api:dev', 'Always')] });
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
        'Failed to look for what uses the image',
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
    await renderInApp(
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
