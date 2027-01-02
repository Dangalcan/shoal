import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  act,
  cleanup,
  renderInApp,
  screen,
  fireEvent,
  waitFor,
  within,
} from '../utils';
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

/** What the main process answers when those manifests go to `context`. */
const moveOf = (manifests: Manifest[], context: string) => ({
  context,
  previous: manifests
    .filter((m) => m.cluster_context !== context)
    .map((m) => ({ id: m.id, context: m.cluster_context })),
});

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
        data: [
          folder(10, 'shop'),
          folder(11, 'inner', 10),
          folder(12, 'deep', 11),
          folder(13, 'beside'),
        ],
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
      /** The two answers to which manifests move; none when it is not asked. */
      answers: () => within(dialog).queryAllByRole('radio'),
      answer: (name: string) =>
        fireEvent.click(within(dialog).getByRole('radio', { name })),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('says how many there are and of which contexts, and proposes none', async () => {
    await show([...MIXED, manifest(6, 'staging', 13), manifest(7, '', null)]);

    const { dialog, field, from, notes, move, answers } = openDialog();

    expect(dialog).toHaveTextContent('shop');
    expect(dialog).toHaveTextContent('5 manifests of this folder');
    expect(dialog).toHaveTextContent('The same ones that Apply folder applies');
    // There are subfolders, with nothing to move: there is nothing to ask.
    expect(answers()).toEqual([]);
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
    api.setManifestFolderContext.mockResolvedValue({
      success: true,
      data: moveOf(MIXED, 'prod'),
    });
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
      'prod',
      false
    );
    expect(api.saveManifest).not.toHaveBeenCalled();
    expect(mockToast.success).toHaveBeenCalledWith(
      '4 manifests of "shop" moved to prod.',
      expect.anything()
    );
  });

  it('leaves them without a context when that is what is chosen', async () => {
    await show([...MIXED, manifest(8, '')]);
    api.setManifestFolderContext.mockResolvedValue({
      success: true,
      data: moveOf(MIXED.slice(0, 1), ''),
    });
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
        '1 manifest of "shop" left without a context.',
        expect.anything()
      )
    );
    expect(api.setManifestFolderContext).toHaveBeenCalledWith(10, '', false);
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

  describe('with more manifests in its subfolders', () => {
    /** Two of the folder, and three below it: one of them two folders down. */
    const TREE = [
      manifest(1, 'kind-dev'),
      manifest(2, 'prod'),
      manifest(3, 'kind-dev', 11),
      manifest(4, 'deleted', 11),
      manifest(5, 'staging', 12),
      manifest(6, 'staging', 13),
      manifest(7, 'staging', null),
    ];
    const [ONLY, ALL] = ['Only this folder', 'This folder and its subfolders'];

    it('asks whether they move too, with the number of each answer', async () => {
      await show(TREE);

      const { dialog, answers } = openDialog();

      expect(
        within(dialog).getByRole('radiogroup', { name: 'Which manifests move' })
      ).toBeInTheDocument();
      const [only, all] = answers();
      expect(only).toHaveAccessibleName(ONLY);
      expect(only).toHaveAccessibleDescription('2 manifests');
      expect(only).toBeChecked();
      expect(all).toHaveAccessibleName(ALL);
      expect(all).toHaveAccessibleDescription('5 manifests');
      expect(all).not.toBeChecked();
    });

    it('says what moves with each answer, and keeps the context', async () => {
      await show(TREE);
      const { dialog, field, from, notes, move, choose, answer } = openDialog();

      choose('prod');
      expect(from()).toEqual(['1 manifest of kind-dev', '1 manifest of prod']);
      expect(dialog).toHaveTextContent('2 manifests of this folder');
      expect(notes()[0]).toBe('1 manifest is in prod already.');
      expect(move()).toHaveTextContent('Move 1 manifest');

      answer(ALL);
      expect(from()).toEqual([
        '1 manifest of deleted (not in the kubeconfig)',
        '2 manifests of kind-dev',
        '1 manifest of prod',
        '1 manifest of staging',
      ]);
      expect(dialog).toHaveTextContent(
        '5 manifests of this folder and its subfolders'
      );
      expect(dialog).toHaveTextContent(
        'Apply folder applies only the ones directly inside this folder.'
      );
      expect(field.selectedOptions[0]).toHaveTextContent('prod');
      expect(notes()).toEqual([
        '1 manifest is in prod already.',
        'What you applied to kind-dev or staging is still there: moving a manifest changes nothing in the clusters.',
      ]);
      expect(move()).toHaveTextContent('Move 4 manifests');

      answer(ONLY);
      expect(move()).toHaveTextContent('Move 1 manifest');
    });

    it('leaves the subfolders alone unless it is told', async () => {
      await show(TREE);
      api.setManifestFolderContext.mockResolvedValue({
        success: true,
        data: moveOf(TREE.slice(0, 2), 'staging'),
      });
      const { choose, move } = openDialog();
      choose('staging');
      fireEvent.click(move());

      await waitFor(() =>
        expect(mockToast.success).toHaveBeenCalledWith(
          '2 manifests of "shop" moved to staging.',
          expect.anything()
        )
      );
      expect(api.setManifestFolderContext).toHaveBeenCalledExactlyOnceWith(
        10,
        'staging',
        false
      );
    });

    it('moves them all with one call, and undoes them with one', async () => {
      await show(TREE);
      const moved = moveOf(TREE.slice(0, 5), 'prod');
      api.setManifestFolderContext.mockResolvedValue({
        success: true,
        data: moved,
      });
      const { choose, move, answer } = openDialog();
      answer(ALL);
      choose('prod');
      fireEvent.click(move());

      await waitFor(() =>
        expect(mockToast.success).toHaveBeenCalledWith(
          '4 manifests of "shop" and its subfolders moved to prod.',
          expect.anything()
        )
      );
      expect(api.setManifestFolderContext).toHaveBeenCalledExactlyOnceWith(
        10,
        'prod',
        true
      );

      api.undoManifestContextMove.mockResolvedValue({ success: true, data: 4 });
      const [, options] = mockToast.success.mock.lastCall!;
      await act(async () => options.action.onClick());
      expect(api.undoManifestContextMove).toHaveBeenCalledExactlyOnceWith(
        moved
      );
      expect(mockToast.success).toHaveBeenLastCalledWith(
        '4 manifests of "shop" and its subfolders are back in the context they had.',
        { description: undefined }
      );

      // The next time it asks again, from the start.
      expect(openDialog().answers()[0]).toBeChecked();
    });

    it('opens for a folder that has none of its own', async () => {
      await show(TREE.slice(2));

      const { dialog, notes, move, choose, answer, answers } = openDialog();

      expect(answers()[0]).toBeChecked();
      expect(answers()[0]).toHaveAccessibleDescription('0 manifests');
      expect(dialog).toHaveTextContent('They are all in its subfolders.');
      expect(
        within(dialog).queryByRole('list', { name: 'Current contexts' })
      ).toBeNull();
      choose('prod');
      expect(notes()).toEqual([
        'There is nothing to move: this folder has none of its own.',
      ]);
      expect(move()).toBeDisabled();

      answer(ALL);
      expect(move()).toHaveTextContent('Move 3 manifests');
      expect(move()).toBeEnabled();
    });
  });

  it('opens nothing for a folder with no manifests, nor below it', async () => {
    await show([manifest(6, 'prod', 13), manifest(7, 'prod', null)]);

    fireEvent.click(screen.getByRole('button', { name: 'Change context' }));

    expect(mockToast.info).toHaveBeenCalledWith(
      'This folder has no manifests to move'
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('Undo, in the message that says it is done', () => {
    /** The button of the last message of a kind, as sonner calls it. */
    const buttonOf = (kind: 'success' | 'error') => {
      const [, options] = mockToast[kind].mock.lastCall!;
      const { label, onClick } = options.action;
      return { label, press: () => act(async () => onClick()) };
    };
    const inContext = (context: string) =>
      screen.queryAllByText(`Context: ${context}`).length;
    const store = (manifests: Manifest[]) =>
      api.getManifests.mockResolvedValue({ success: true, data: manifests });

    /** Moves the folder of MIXED to prod, and leaves it there. */
    async function moveToProd() {
      await show(MIXED);
      const move = moveOf(MIXED, 'prod');
      api.setManifestFolderContext.mockResolvedValue({
        success: true,
        data: move,
      });
      const { choose, move: button } = openDialog();
      choose('prod');
      store(MIXED.map((m) => ({ ...m, cluster_context: 'prod' })));
      fireEvent.click(button());
      await waitFor(() => expect(inContext('prod')).toBe(5));
      return move;
    }

    it('gives back what each one had, as the database said it', async () => {
      const move = await moveToProd();
      expect(mockToast.success.mock.lastCall![1].duration).toBeGreaterThan(
        10_000
      );
      const undo = buttonOf('success');
      expect(undo.label).toBe('Undo');
      api.undoManifestContextMove.mockResolvedValue({ success: true, data: 4 });
      store(MIXED);

      await undo.press();

      expect(api.undoManifestContextMove).toHaveBeenCalledExactlyOnceWith(move);
      expect(inContext('kind-dev')).toBe(2);
      expect(inContext('prod')).toBe(1);
      expect(mockToast.success).toHaveBeenLastCalledWith(
        '4 manifests of "shop" are back in the context they had.',
        { description: undefined }
      );

      // The button is there until the message has gone away.
      await undo.press();
      expect(api.undoManifestContextMove).toHaveBeenCalledTimes(1);
    });

    it('says which ones did not go back', async () => {
      await moveToProd();
      const undo = buttonOf('success');
      api.undoManifestContextMove.mockResolvedValue({ success: true, data: 1 });
      await undo.press();

      expect(mockToast.success).toHaveBeenLastCalledWith(
        '1 manifest of "shop" is back in the context it had.',
        {
          description: '3 manifests did not go back: changed or deleted later.',
        }
      );
    });

    it('says it when none went back', async () => {
      await moveToProd();
      const undo = buttonOf('success');
      api.undoManifestContextMove.mockResolvedValue({ success: true, data: 0 });
      await undo.press();

      expect(mockToast.info).toHaveBeenCalledWith(
        'Nothing to undo: what was moved of "shop" was changed or deleted later.'
      );
    });

    it('can be tried again when it fails', async () => {
      const move = await moveToProd();
      api.undoManifestContextMove.mockResolvedValueOnce({
        success: false,
        error: 'database is locked',
      });
      await buttonOf('success').press();

      expect(mockToast.error).toHaveBeenCalledWith(
        'The manifests of "shop" could not be moved back',
        expect.objectContaining({ description: 'database is locked' })
      );
      const again = buttonOf('error');
      expect(again.label).toBe('Try again');
      api.undoManifestContextMove.mockResolvedValue({ success: true, data: 4 });
      store(MIXED);
      await again.press();

      expect(api.undoManifestContextMove).toHaveBeenCalledTimes(2);
      expect(api.undoManifestContextMove).toHaveBeenLastCalledWith(move);
      expect(inContext('kind-dev')).toBe(2);
    });

    it('works after leaving the page, and updates it if it is open again', async () => {
      const move = await moveToProd();
      const undo = buttonOf('success');
      cleanup();
      await renderInApp(<Manifests />, { api });
      fireEvent.click(await screen.findByText('shop'));
      expect(inContext('prod')).toBe(5);
      api.undoManifestContextMove.mockResolvedValue({ success: true, data: 4 });
      store(MIXED);

      await undo.press();

      expect(api.undoManifestContextMove).toHaveBeenCalledWith(move);
      expect(inContext('kind-dev')).toBe(2);
    });

    it('works with no page of manifests open', async () => {
      await moveToProd();
      const undo = buttonOf('success');
      cleanup();
      api.getManifests.mockClear();
      api.undoManifestContextMove.mockResolvedValue({ success: true, data: 4 });

      await undo.press();

      expect(api.getManifests).not.toHaveBeenCalled();
      expect(mockToast.success).toHaveBeenLastCalledWith(
        '4 manifests of "shop" are back in the context they had.',
        expect.anything()
      );
    });

    it('is of its own move when another one comes after', async () => {
      const first = await moveToProd();
      const undoFirst = buttonOf('success');
      const second = {
        context: 'staging',
        previous: [{ id: 2, context: 'x' }],
      };
      api.setManifestFolderContext.mockResolvedValue({
        success: true,
        data: second,
      });
      const { choose, move } = openDialog();
      choose('staging');
      fireEvent.click(move());
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const undoSecond = buttonOf('success');

      await undoFirst.press();
      expect(api.undoManifestContextMove).toHaveBeenLastCalledWith(first);
      await undoSecond.press();
      expect(api.undoManifestContextMove).toHaveBeenLastCalledWith(second);
    });

    it('does not let an open editor take the manifest back', async () => {
      await moveToProd();
      const undo = buttonOf('success');
      fireEvent.click(screen.getAllByTitle('Edit Manifest')[0]!);
      const field = screen.getByLabelText('Context');
      expect(field).toHaveValue('prod');
      store(MIXED);
      await undo.press();

      expect(field).toHaveValue('kind-dev');
      fireEvent.change(screen.getByLabelText('YAML Configuration'), {
        target: { value: 'kind: Service' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Update Manifest' }));

      await waitFor(() =>
        expect(api.saveManifest).toHaveBeenCalledWith(
          expect.objectContaining({ id: 1, cluster_context: 'kind-dev' })
        )
      );
    });

    it('changes where an open Apply dialog says that it goes', async () => {
      await moveToProd();
      const undo = buttonOf('success');
      fireEvent.click(screen.getAllByTitle('Apply to Cluster')[0]!);
      const dialog = await screen.findByRole('dialog', {
        name: 'Apply Manifest',
      });
      expect(dialog).toHaveTextContent('manifest-1 → prod');
      store(MIXED);

      await undo.press();

      expect(dialog).toHaveTextContent('manifest-1 → kind-dev');
    });
  });
});
