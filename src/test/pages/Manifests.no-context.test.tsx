import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderInApp, screen, fireEvent, waitFor, within } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { Manifests } from '../../pages/Manifests';
import type { Manifest } from '../../types.d';

/**
 * To which cluster a manifest belongs, on the whole page: what is stored for
 * a new one, for one that is edited, and when the dialog has to ask.
 */

const NONE_ACTIVE = {
  success: false,
  error: 'kubectl: error: current-context is not set',
};

const manifest = (cluster_context: string): Manifest => ({
  id: 7,
  name: 'web',
  cluster_context,
  content: 'kind: Pod',
  folder_id: null,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
});

describe('The context of a manifest', () => {
  let api: ReturnType<typeof createMockElectronAPI>;

  /** The page with one manifest, that belongs to `own`. */
  async function show(
    own: string,
    active?: string,
    clusters = ['kind-dev', 'prod']
  ) {
    api = createMockElectronAPI({
      getClusters: vi.fn().mockResolvedValue({ success: true, data: clusters }),
      getCurrentContext: vi
        .fn()
        .mockResolvedValue(
          active ? { success: true, data: active } : NONE_ACTIVE
        ),
      getManifests: vi
        .fn()
        .mockResolvedValue({ success: true, data: [manifest(own)] }),
    });
    await renderInApp(<Manifests />, { api });
    await screen.findByTitle('Edit Manifest');
    // The list and the active context are read when the app starts.
    await waitFor(() => expect(api.getCurrentContext).toHaveBeenCalledTimes(2));
  }

  async function openApply() {
    fireEvent.click(screen.getByTitle('Apply to Cluster'));
    return within(await screen.findByRole('dialog'));
  }

  beforeEach(() => {
    localStorage.clear();
  });

  it.each([
    ['none is active', undefined],
    ['another one is active', 'prod'],
  ])('stays when it is edited while %s', async (_when, active) => {
    await show('kind-dev', active);
    fireEvent.click(screen.getByTitle('Edit Manifest'));
    fireEvent.change(screen.getByLabelText('YAML Configuration'), {
      target: { value: 'kind: Service' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update Manifest' }));

    await waitFor(() =>
      expect(api.saveManifest).toHaveBeenCalledWith({
        id: 7,
        name: 'web',
        content: 'kind: Service',
        cluster_context: 'kind-dev',
      })
    );
  });

  it('is asked for when it has none, and then kubectl goes there', async () => {
    await show('');
    expect(screen.getByText('Context: asked when applied')).toBeVisible();

    const dialog = await openApply();
    const apply = dialog.getByRole('button', { name: 'Apply' });
    expect(dialog.getByText(/It belongs to no context/)).toBeVisible();
    // Nothing is chosen for the user, and no namespaces are read of nowhere.
    expect(apply).toBeDisabled();
    expect(api.getNamespaces).not.toHaveBeenCalled();

    fireEvent.change(dialog.getByLabelText('Context to apply to'), {
      target: { value: 'prod' },
    });
    expect(screen.getByRole('dialog')).toHaveTextContent('web → prod');
    fireEvent.click(dialog.getByLabelText(/Into this namespace/));
    fireEvent.change(dialog.getByLabelText('Namespace to apply to'), {
      target: { value: 'shop' },
    });
    fireEvent.click(apply);

    await waitFor(() =>
      expect(api.applyManifest).toHaveBeenCalledWith(7, {
        namespace: 'shop',
        contextName: 'prod',
      })
    );
    expect(api.getNamespaces).toHaveBeenCalledWith('prod');
    // The namespace is remembered for the cluster it went to.
    await waitFor(() =>
      expect(
        JSON.parse(
          localStorage.getItem('k8s_desktop_manifest_apply_namespaces') ?? '{}'
        )
      ).toEqual({ byManifest: { 7: 'shop' }, byContext: { prod: 'shop' } })
    );
  });

  it('cannot be chosen when the kubeconfig has none, and the dialog says so', async () => {
    await show('', undefined, []);

    const dialog = await openApply();

    expect(
      dialog.getByText(/Shoal has found none in the kubeconfig/)
    ).toBeVisible();
    expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  it('is the active one, to begin with, for a manifest that has none', async () => {
    await show('', 'prod');

    const dialog = await openApply();

    expect(dialog.getByLabelText('Context to apply to')).toHaveValue('prod');
    expect(dialog.getByRole('button', { name: 'Apply' })).toBeEnabled();
  });

  it('is asked for when its own is gone, and the active one is not assumed', async () => {
    await show('kind-deleted', 'prod');

    const dialog = await openApply();

    expect(
      dialog.getByText(/"kind-deleted" is not in the kubeconfig any more/)
    ).toBeVisible();
    expect(dialog.getByLabelText('Context to apply to')).toHaveValue('');
    expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  it('is not asked for when the manifest has one', async () => {
    await show('kind-dev', 'prod');

    const dialog = await openApply();

    expect(dialog.queryByLabelText('Context to apply to')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(api.applyManifest).toHaveBeenCalledWith(7, {}));
  });
});
