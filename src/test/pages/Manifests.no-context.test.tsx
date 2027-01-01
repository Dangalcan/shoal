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

const SHOP = {
  id: 10,
  name: 'shop',
  parent_id: null,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
};

describe('The context of a manifest', () => {
  let api: ReturnType<typeof createMockElectronAPI>;

  /** The page with one manifest, that belongs to `own`. */
  async function show(
    own: string,
    active?: string,
    clusters = ['kind-dev', 'prod'],
    others: Manifest[] = []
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
        .mockResolvedValue({ success: true, data: [manifest(own), ...others] }),
      getManifestFolders: vi
        .fn()
        .mockResolvedValue({ success: true, data: [SHOP] }),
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

  /** The editor of the manifest, or of a new one. */
  function openEditor(
    button: HTMLElement = screen.getByTitle('Edit Manifest')
  ) {
    fireEvent.click(button);
    const field = screen.getByLabelText<HTMLSelectElement>('Context');
    return {
      field,
      notes: () =>
        within(screen.getByRole('status'))
          .queryAllByText(/./)
          .map((note) => note.textContent),
      choose: (context: string) =>
        fireEvent.change(field, { target: { value: context } }),
      save: () =>
        fireEvent.click(
          screen.getByRole('button', { name: /^(Save|Update) Manifest$/ })
        ),
    };
  }

  const options = (field: HTMLSelectElement) =>
    [...field.options].map((option) => option.text);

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

  it('moves to another one when it is chosen in the editor', async () => {
    await show('kind-dev', 'prod');
    const { field, notes, choose, save } = openEditor();
    // Its own, and not the active one.
    expect(field).toHaveValue('kind-dev');
    expect(field).toHaveAttribute('title', 'kind-dev');
    expect(options(field)).toEqual([
      'None: ask when it is applied',
      'kind-dev',
      'prod',
    ]);
    expect(notes()).toEqual([]);

    choose('prod');
    expect(notes()).toEqual([
      'If you applied it to kind-dev, it is still there.',
    ]);
    expect(field).toHaveAccessibleDescription(/it is still there/);
    save();

    await waitFor(() =>
      expect(api.saveManifest).toHaveBeenCalledWith({
        id: 7,
        name: 'web',
        content: 'kind: Pod',
        cluster_context: 'prod',
      })
    );
    // kubectl is not asked for anything until it is applied.
    expect(api.applyManifest).not.toHaveBeenCalled();
  });

  it('can be taken away in the editor', async () => {
    await show('kind-dev', 'prod');
    const { notes, choose, save } = openEditor();

    choose('');
    expect(notes()).toEqual([
      'Shoal asks for one each time you apply it.',
      'If you applied it to kind-dev, it is still there.',
    ]);
    save();

    await waitFor(() =>
      expect(api.saveManifest).toHaveBeenCalledWith(
        expect.objectContaining({ id: 7, cluster_context: '' })
      )
    );
  });

  it('is given in the editor to one that has none, and is none until then', async () => {
    await show('', 'prod');
    const { field, notes, choose, save } = openEditor();
    // The active one is not assumed.
    expect(field).toHaveValue('');
    expect(notes()).toEqual(['Shoal asks for one each time you apply it.']);

    choose('kind-dev');
    // Shoal does not know where it was applied.
    expect(notes()).toEqual([]);
    save();

    await waitFor(() =>
      expect(api.saveManifest).toHaveBeenCalledWith(
        expect.objectContaining({ id: 7, cluster_context: 'kind-dev' })
      )
    );
  });

  it('is not the one chosen before, when the editor was cancelled', async () => {
    await show('kind-dev', 'prod');
    openEditor().choose('prod');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(openEditor().field).toHaveValue('kind-dev');
  });

  it('says in the editor that it is gone, and stays until another is chosen', async () => {
    await show('kind-deleted', 'prod');
    const { field, notes, choose, save } = openEditor();
    expect(field).toHaveValue('kind-deleted');
    expect(options(field)).toEqual([
      'None: ask when it is applied',
      'kind-deleted (not in the kubeconfig)',
      'kind-dev',
      'prod',
    ]);
    expect(notes()).toEqual([
      '"kind-deleted" is not in the kubeconfig any more. Shoal asks for another one each time you apply it, until you choose one here.',
    ]);

    choose('prod');
    // There is no cluster to look for it in, and the old one can be put back.
    expect(notes()).toEqual([]);
    expect(options(field)).toContain('kind-deleted (not in the kubeconfig)');
    choose('kind-deleted');
    save();

    await waitFor(() =>
      expect(api.saveManifest).toHaveBeenCalledWith(
        expect.objectContaining({ id: 7, cluster_context: 'kind-deleted' })
      )
    );
  });

  it('is not called gone when the kubeconfig could not be read', async () => {
    await show('kind-dev', undefined, []);
    const { field, notes } = openEditor();

    expect(field).toHaveValue('kind-dev');
    expect(options(field)).toEqual([
      'None: ask when it is applied',
      'kind-dev',
    ]);
    expect(notes()).toEqual([]);
  });

  it.each([
    ['the active one', 'prod', undefined, 'prod'],
    ['none, when none is active', undefined, undefined, ''],
    ['another one, when it is chosen', 'prod', 'kind-dev', 'kind-dev'],
  ])(
    'is for a new manifest %s',
    async (_which, active, chosen, cluster_context) => {
      await show('kind-dev', active);
      const { field, choose, save } = openEditor(
        screen.getByRole('button', { name: 'New Manifest' })
      );
      expect(field).toHaveValue(active ?? '');
      if (chosen) choose(chosen);
      fireEvent.change(screen.getByLabelText('Name'), {
        target: { value: 'db' },
      });
      fireEvent.change(screen.getByLabelText('YAML Configuration'), {
        target: { value: 'kind: Service' },
      });
      save();

      await waitFor(() =>
        expect(api.saveManifest).toHaveBeenCalledWith({
          id: undefined,
          name: 'db',
          content: 'kind: Service',
          cluster_context,
          folder_id: null,
        })
      );
    }
  );

  it('says in the editor when the folder would be of two clusters', async () => {
    const inShop = (id: number, cluster_context: string): Manifest => ({
      ...manifest(cluster_context),
      id,
      name: `web-${id}`,
      folder_id: SHOP.id,
    });
    await show('prod', 'prod', undefined, [
      inShop(8, 'kind-dev'),
      inShop(9, 'kind-dev'),
      inShop(11, ''),
    ]);
    const MIXED =
      'This folder also has manifests of kind-dev, so it cannot be applied as a whole.';

    // The root is not a folder: what else is there does not matter.
    expect(openEditor().notes()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByText('shop'));
    const { notes, choose } = openEditor(
      within(
        screen.getByText('web-8').closest<HTMLElement>('.manifest-card')!
      ).getByTitle('Edit Manifest')
    );
    expect(notes()).toEqual([]);
    choose('prod');
    expect(notes()).toEqual([
      'If you applied it to kind-dev, it is still there.',
      MIXED,
    ]);
    // One with no context goes with the others.
    choose('');
    expect(notes()).not.toContain(MIXED);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // A new one starts with the active context, which is not theirs.
    expect(
      openEditor(screen.getByRole('button', { name: 'New Manifest' })).notes()
    ).toEqual([MIXED]);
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
