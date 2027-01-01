import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderInApp, screen, fireEvent, waitFor, within } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { mockToast } from '../mocks/toast-mock';
import { Manifests } from '../../pages/Manifests';
import type { Manifest, ManifestFolder } from '../../types.d';

/**
 * Moving the manifests of a folder to another context, on the whole page:
 * which ones move, what the dialog says before, and what is left after.
 */

const folder = (
  id: number,
  name: string,
  parent_id: number | null = null
): ManifestFolder => ({
  id,
  name,
  parent_id,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
});

const manifest = (
  id: number,
  cluster_context: string,
  folder_id: number | null = 10
): Manifest => ({
  id,
  name: `manifest-${id}`,
  cluster_context,
  content: 'kind: Pod',
  folder_id,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
});

/** Two of one cluster, one of another, one of none and one that is gone. */
const MIXED = [
  manifest(1, 'kind-dev'),
  manifest(2, 'prod'),
  manifest(3, 'kind-dev'),
  manifest(4, ''),
  manifest(5, 'deleted'),
];

describe('The context of a folder of manifests', () => {
  let api: ReturnType<typeof createMockElectronAPI>;

  /** The page, inside the folder `shop`. */
  async function show(
    manifests: Manifest[],
    clusters = ['kind-dev', 'prod', 'staging']
  ) {
    api = createMockElectronAPI({
      getClusters: vi.fn().mockResolvedValue({ success: true, data: clusters }),
      getCurrentContext: vi
        .fn()
        .mockResolvedValue({ success: true, data: 'kind-dev' }),
      getManifests: vi
        .fn()
        .mockResolvedValue({ success: true, data: manifests }),
      getManifestFolders: vi.fn().mockResolvedValue({
        success: true,
        data: [folder(10, 'shop'), folder(11, 'inner', 10)],
      }),
    });
    await renderInApp(<Manifests />, { api });
    fireEvent.click(await screen.findByText('shop'));
    await waitFor(() => expect(api.getCurrentContext).toHaveBeenCalledTimes(2));
  }

  function openDialog() {
    fireEvent.click(screen.getByRole('button', { name: 'Change context' }));
    const dialog = screen.getByRole('dialog', { name: 'Change Context' });
    const field =
      within(dialog).getByLabelText<HTMLSelectElement>('Context to move to');
    return {
      dialog,
      field,
      from: () =>
        within(within(dialog).getByRole('list', { name: 'Current contexts' }))
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      notes: () =>
        within(within(dialog).getByRole('status'))
          .queryAllByText(/./)
          .map((note) => note.textContent),
      choose: (label: string) => {
        const option = [...field.options].find((o) => o.text === label);
        fireEvent.change(field, { target: { value: option?.value } });
      },
      move: () => within(dialog).getByRole('button', { name: /^Move/ }),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('says how many there are and of which contexts, and proposes none', async () => {
    await show([...MIXED, manifest(6, 'staging', 11), manifest(7, '', null)]);

    const { dialog, field, from, notes, move } = openDialog();

    expect(dialog).toHaveTextContent('shop');
    expect(dialog).toHaveTextContent('5 manifests of this folder');
    expect(dialog).toHaveTextContent('subfolders are not included');
    expect(from()).toEqual([
      '1 manifest of deleted (not in the kubeconfig)',
      '2 manifests of kind-dev',
      '1 manifest of prod',
      '1 manifest without a context',
    ]);
    expect([...field.options].map((option) => option.text)).toEqual([
      'Choose a context',
      'None: ask when they are applied',
      'kind-dev',
      'prod',
      'staging',
    ]);
    expect(notes()).toEqual([]);
    expect(move()).toBeDisabled();
  });

  it('moves them all at once, and shows them where they are', async () => {
    await show(MIXED);
    api.setManifestFolderContext.mockResolvedValue({ success: true, data: 4 });
    const { choose, notes, move } = openDialog();

    choose('prod');
    expect(notes()).toEqual([
      '1 manifest is in prod already.',
      'What you applied to kind-dev is still there: moving a manifest changes nothing in the clusters.',
    ]);
    api.getManifests.mockResolvedValue({
      success: true,
      data: MIXED.map((m) => ({ ...m, cluster_context: 'prod' })),
    });
    fireEvent.click(move());

    await waitFor(() =>
      expect(screen.getAllByText('Context: prod')).toHaveLength(5)
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.setManifestFolderContext).toHaveBeenCalledExactlyOnceWith(
      10,
      'prod'
    );
    expect(api.saveManifest).not.toHaveBeenCalled();
    expect(mockToast.success).toHaveBeenCalledWith(
      '4 manifests moved to prod.',
      expect.anything()
    );
  });

  it('leaves them without a context when that is what is chosen', async () => {
    await show([...MIXED, manifest(8, '')]);
    api.setManifestFolderContext.mockResolvedValue({ success: true, data: 1 });
    const { choose, notes, move } = openDialog();

    choose('None: ask when they are applied');
    expect(notes()).toEqual([
      '2 manifests have none already.',
      'Shoal asks for a context each time you apply them.',
      'What you applied to kind-dev or prod is still there: moving a manifest changes nothing in the clusters.',
    ]);
    expect(move()).toHaveTextContent('Move 4 manifests');
    fireEvent.click(move());

    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(
        '1 manifest left without a context.',
        expect.anything()
      )
    );
    expect(api.setManifestFolderContext).toHaveBeenCalledWith(10, '');
  });

  it.each([
    ['prod', 'prod', 'they are all in prod already'],
    ['', 'None: ask when they are applied', 'none of them has a context'],
  ])(
    'has nothing to move from "%s" to the same one',
    async (own, label, why) => {
      await show([manifest(1, own), manifest(2, own)]);
      const { choose, notes, move } = openDialog();

      choose(label);

      expect(notes()).toEqual([`There is nothing to move: ${why}.`]);
      expect(move()).toBeDisabled();
    }
  );

  it('counts one, and says nothing of a cluster that is gone', async () => {
    await show([manifest(5, 'deleted'), manifest(1, ''), manifest(4, '')]);
    const { choose, notes, move } = openDialog();

    choose('staging');
    expect(notes()).toEqual([]);
    expect(move()).toHaveTextContent('Move 3 manifests');

    choose('None: ask when they are applied');
    expect(notes()).toEqual([
      '2 manifests have none already.',
      'Shoal asks for a context each time you apply them.',
    ]);
    expect(move()).toHaveTextContent('Move 1 manifest');
  });

  it('says "have" or "has", "are" or "is"', async () => {
    await show([
      manifest(1, 'prod'),
      manifest(2, 'prod'),
      manifest(3, 'deleted'),
      manifest(4, ''),
    ]);
    const { choose, notes } = openDialog();

    choose('prod');
    expect(notes()).toEqual(['2 manifests are in prod already.']);
    choose('None: ask when they are applied');
    expect(notes()[0]).toBe('1 manifest has none already.');
  });

  it('keeps the dialog and the choice when they could not be moved', async () => {
    await show(MIXED);
    api.setManifestFolderContext.mockResolvedValue({
      success: false,
      error: 'database is locked',
    });
    const { dialog, field, choose, move } = openDialog();
    choose('staging');
    fireEvent.click(move());

    await waitFor(() => expect(move()).toBeEnabled());
    expect(mockToast.error).toHaveBeenCalledWith(
      'Failed to move the manifests',
      expect.objectContaining({ description: 'database is locked' })
    );
    expect(dialog).toBeInTheDocument();
    expect(field.selectedOptions[0]).toHaveTextContent('staging');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is the way out when the folder cannot be applied as a whole', async () => {
    await show(MIXED);

    fireEvent.click(screen.getByRole('button', { name: 'Apply folder' }));

    expect(mockToast.info).toHaveBeenCalledWith(
      expect.stringContaining('move them all to one with Change context')
    );
    expect(
      screen.getByRole('button', { name: 'Change context' })
    ).toBeInTheDocument();
  });

  it('opens nothing for a folder with no manifests of its own', async () => {
    await show([manifest(6, 'prod', 11)]);

    fireEvent.click(screen.getByRole('button', { name: 'Change context' }));

    expect(mockToast.info).toHaveBeenCalledWith(
      'This folder has no manifests to move'
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
