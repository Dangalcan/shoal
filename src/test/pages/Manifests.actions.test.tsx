import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderInApp, screen, fireEvent, waitFor, within } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { mockToast } from '../mocks/toast-mock';
import { Manifests } from '../../pages/Manifests';
import {
  FOLDER_DRAG_TYPE,
  MANIFEST_DRAG_TYPE,
} from '../../features/manifests/manifest-dnd';
import type { Manifest, ManifestFolder } from '../../types.d';

const makeManifest = (overrides: Partial<Manifest> = {}): Manifest => ({
  id: 1,
  name: 'web',
  cluster_context: 'kind-dev',
  content: 'apiVersion: v1\nkind: Pod',
  folder_id: null,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
  ...overrides,
});

const makeFolder = (
  overrides: Partial<ManifestFolder> = {}
): ManifestFolder => ({
  id: 10,
  name: 'Prod',
  parent_id: null,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
  ...overrides,
});

/** dataTransfer stand-in for fireEvent drag events. */
const dataTransfer = (
  types: string[],
  data: Record<string, string> = {},
  files: File[] = []
) => ({
  types,
  files,
  getData: (type: string) => data[type] ?? '',
  setData: vi.fn(),
  dropEffect: 'none',
  effectAllowed: 'all',
});

describe('Manifests page actions', () => {
  let api: ReturnType<typeof createMockElectronAPI>;

  const renderWith = (
    manifests: Manifest[] = [makeManifest()],
    folders: ManifestFolder[] = []
  ) => {
    api.getManifests = vi
      .fn()
      .mockResolvedValue({ success: true, data: manifests });
    api.getManifestFolders = vi
      .fn()
      .mockResolvedValue({ success: true, data: folders });
    return renderInApp(<Manifests />, { api });
  };

  const openEditor = async () => {
    fireEvent.click(
      await screen.findByRole('button', { name: 'New Manifest' })
    );
    return screen.getByRole('dialog');
  };

  beforeEach(() => {
    localStorage.clear();
    api = createMockElectronAPI({
      getCurrentContext: vi
        .fn()
        .mockResolvedValue({ success: true, data: 'kind-dev' }),
    });
  });

  describe('loading the library', () => {
    const failure = { success: false, error: 'database is locked' };

    it('shows the database error with a Retry button instead of the empty state', async () => {
      api.getManifests = vi.fn().mockResolvedValue(failure);
      api.getManifestFolders = vi
        .fn()
        .mockResolvedValue({ success: true, data: [] });
      await renderInApp(<Manifests />, { api });

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        'The manifest library could not be loaded.'
      );
      expect(alert).toHaveTextContent('database is locked');
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
      expect(
        screen.queryByText('No saved manifests found.')
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText('Loading manifests...')
      ).not.toBeInTheDocument();
      // The toast still names the failure once.
      expect(mockToast.error).toHaveBeenCalledWith(
        'Failed to fetch manifests',
        expect.objectContaining({ description: 'database is locked' })
      );
    });

    it('reloads the library from the Retry button', async () => {
      api.getManifests = vi
        .fn()
        .mockResolvedValueOnce(failure)
        .mockResolvedValue({ success: true, data: [makeManifest()] });
      api.getManifestFolders = vi
        .fn()
        .mockResolvedValue({ success: true, data: [] });
      await renderInApp(<Manifests />, { api });

      fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));

      expect(await screen.findByText('web')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(api.getManifests).toHaveBeenCalledTimes(2);
      // One Retry reloads both lists: they come from the same database.
      expect(api.getManifestFolders).toHaveBeenCalledTimes(2);
    });

    it('shows the error when the folder list cannot be loaded', async () => {
      api.getManifests = vi.fn().mockResolvedValue({ success: true, data: [] });
      api.getManifestFolders = vi
        .fn()
        .mockResolvedValue({ success: false, error: 'disk I/O error' });
      await renderInApp(<Manifests />, { api });

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'disk I/O error'
      );
      expect(
        screen.queryByText('No saved manifests found.')
      ).not.toBeInTheDocument();
    });

    it('keeps an empty library as the empty state', async () => {
      await renderWith([]);

      expect(
        await screen.findByText('No saved manifests found.')
      ).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('keeps the cards on screen when a refresh fails', async () => {
      api.getManifests = vi
        .fn()
        .mockResolvedValueOnce({
          success: true,
          data: [makeManifest({ id: 3 })],
        })
        .mockResolvedValue(failure);
      api.getManifestFolders = vi
        .fn()
        .mockResolvedValue({ success: true, data: [] });
      await renderInApp(<Manifests />, { api });

      // A successful delete refreshes the list, and that refresh fails.
      fireEvent.click(await screen.findByTitle('Delete'));
      fireEvent.click(screen.getByRole('button', { name: 'Delete Manifest' }));

      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(
          'Failed to fetch manifests',
          expect.objectContaining({ description: 'database is locked' })
        )
      );
      expect(screen.getByText('web')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('create and edit', () => {
    it('saves a new manifest in the current folder with the active context', async () => {
      await renderWith([]);
      await openEditor();
      // Wait for the active context so the save uses it.
      await waitFor(() => expect(api.getCurrentContext).toHaveBeenCalled());

      fireEvent.change(screen.getByLabelText('Name'), {
        target: { value: 'nginx' },
      });
      fireEvent.change(screen.getByLabelText('YAML Configuration'), {
        target: { value: 'kind: Deployment' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save Manifest' }));

      await waitFor(() =>
        expect(api.saveManifest).toHaveBeenCalledWith({
          id: undefined,
          name: 'nginx',
          content: 'kind: Deployment',
          cluster_context: 'kind-dev',
          folder_id: null,
        })
      );
      expect(mockToast.success).toHaveBeenCalledWith(
        'Manifest saved successfully'
      );
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      );
      expect(api.getManifests).toHaveBeenCalledTimes(2);
    });

    it('keeps the editor open and reports a failed save', async () => {
      api.saveManifest = vi
        .fn()
        .mockResolvedValue({ success: false, error: 'db locked' });
      await renderWith([]);
      await openEditor();

      fireEvent.change(screen.getByLabelText('Name'), {
        target: { value: 'nginx' },
      });
      fireEvent.change(screen.getByLabelText('YAML Configuration'), {
        target: { value: 'kind: Pod' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save Manifest' }));

      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(
          'Failed to save manifest',
          {
            description: 'db locked',
          }
        )
      );
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('disables saving until both fields are filled, and cancel closes the editor', async () => {
      await renderWith([]);
      await openEditor();

      expect(
        screen.getByRole('button', { name: 'Save Manifest' })
      ).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      );
      expect(api.saveManifest).not.toHaveBeenCalled();
    });

    it('edits an existing manifest without moving it', async () => {
      await renderWith([makeManifest({ id: 7, name: 'web', folder_id: null })]);

      fireEvent.click(await screen.findByTitle('Edit Manifest'));
      expect(screen.getByText('Edit Manifest')).toBeInTheDocument();
      expect(screen.getByLabelText('Name')).toHaveValue('web');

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
      expect(mockToast.success).toHaveBeenCalledWith(
        'Manifest updated successfully'
      );
    });

    it('starts a new manifest from an example template', async () => {
      await renderWith([]);

      fireEvent.click(await screen.findByRole('button', { name: 'Examples' }));
      const picker = screen.getByRole('dialog');
      const first = picker.querySelector(
        '.example-templates__item'
      ) as HTMLElement;
      const templateName = first.querySelector(
        '.example-templates__name'
      )?.textContent;
      fireEvent.click(first);

      await waitFor(() =>
        expect(screen.getByText('Create New Manifest')).toBeInTheDocument()
      );
      expect(screen.getByLabelText('Name')).toHaveValue(templateName);
      expect(
        (screen.getByLabelText('YAML Configuration') as HTMLTextAreaElement)
          .value
      ).not.toBe('');
    });
  });

  describe('importing files', () => {
    const fileInput = (container: HTMLElement) =>
      container.querySelector('input[type="file"]') as HTMLInputElement;

    it('imports YAML files and reports the ones it cannot read', async () => {
      const { container } = await renderWith([]);
      await screen.findByText('No saved manifests found.');

      fireEvent.change(fileInput(container), {
        target: {
          files: [
            new File(['kind: Pod'], 'pod.yaml'),
            new File(['kind: Service'], 'svc.YML'),
            new File(['hello'], 'notes.txt'),
          ],
        },
      });

      await waitFor(() => expect(api.saveManifest).toHaveBeenCalledTimes(2));
      expect(api.saveManifest).toHaveBeenCalledWith({
        name: 'pod',
        content: 'kind: Pod',
        cluster_context: 'kind-dev',
        folder_id: null,
      });
      expect(mockToast.success).toHaveBeenCalledWith(
        'Successfully imported 2 manifests'
      );
      expect(mockToast.error).toHaveBeenCalledWith(
        'Failed to import 1 file: Invalid file type: notes.txt'
      );
    });

    it('reports files the database refuses', async () => {
      api.saveManifest = vi
        .fn()
        .mockResolvedValueOnce({ success: true, data: 1 })
        .mockResolvedValueOnce({ success: false, error: 'disk full' })
        .mockResolvedValueOnce({ success: false });
      const { container } = await renderWith([]);
      await screen.findByText('No saved manifests found.');

      fireEvent.change(fileInput(container), {
        target: {
          files: [
            new File(['a: 1'], 'a.yaml'),
            new File(['b: 1'], 'b.yaml'),
            new File(['c: 1'], 'c.yaml'),
          ],
        },
      });

      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(
          'Failed to import 2 files: b.yaml: disk full, c.yaml: Save failed'
        )
      );
      expect(mockToast.success).toHaveBeenCalledWith(
        'Successfully imported 1 manifest'
      );
    });

    it('ignores an empty file selection', async () => {
      const { container } = await renderWith([]);
      await screen.findByText('No saved manifests found.');

      fireEvent.change(fileInput(container), { target: { files: [] } });

      expect(api.saveManifest).not.toHaveBeenCalled();
    });

    it('opens the file picker from the header button and the empty state', async () => {
      const { container } = await renderWith([]);
      const click = vi
        .spyOn(fileInput(container), 'click')
        .mockImplementation(() => {});

      fireEvent.click(await screen.findByText('No saved manifests found.'));
      fireEvent.click(screen.getByRole('button', { name: 'Upload YAML' }));

      expect(click).toHaveBeenCalledTimes(2);
    });

    it('imports files dropped on the page and ignores other drags', async () => {
      const { container } = await renderWith([]);
      await screen.findByText('No saved manifests found.');
      const zone = container.querySelector(
        '.manifests-grid-container'
      ) as HTMLElement;

      fireEvent.dragOver(zone, { dataTransfer: dataTransfer(['text/plain']) });
      expect(zone).not.toHaveClass('is-dragging');
      fireEvent.drop(zone, { dataTransfer: dataTransfer(['text/plain']) });

      fireEvent.dragOver(zone, { dataTransfer: dataTransfer(['Files']) });
      expect(zone).toHaveClass('is-dragging');
      fireEvent.dragLeave(zone, { dataTransfer: dataTransfer(['Files']) });
      expect(zone).not.toHaveClass('is-dragging');

      fireEvent.drop(zone, {
        dataTransfer: dataTransfer(['Files'], {}, [
          new File(['kind: Pod'], 'dropped.yaml'),
        ]),
      });

      await waitFor(() =>
        expect(api.saveManifest).toHaveBeenCalledWith(
          expect.objectContaining({ name: 'dropped', content: 'kind: Pod' })
        )
      );
      expect(api.saveManifest).toHaveBeenCalledTimes(1);
    });
  });

  describe('manifest cards', () => {
    it('deletes a manifest after confirmation', async () => {
      await renderWith([makeManifest({ id: 3 })]);

      fireEvent.click(await screen.findByTitle('Delete'));
      fireEvent.click(screen.getByRole('button', { name: 'Delete Manifest' }));

      await waitFor(() => expect(api.deleteManifest).toHaveBeenCalledWith(3));
      expect(mockToast.success).toHaveBeenCalledWith(
        'Manifest deleted successfully'
      );
    });

    it('reports a failed delete with the database reason', async () => {
      api.deleteManifest = vi
        .fn()
        .mockResolvedValue({ success: false, error: 'database is locked' });
      await renderWith([makeManifest({ id: 3 })]);

      fireEvent.click(await screen.findByTitle('Delete'));
      fireEvent.click(screen.getByRole('button', { name: 'Delete Manifest' }));

      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(
          'Failed to delete manifest',
          { description: 'database is locked' }
        )
      );
      // The card stays: nothing was deleted.
      expect(screen.getByText('web')).toBeInTheDocument();
    });

    it('does not delete when the confirmation is cancelled', async () => {
      await renderWith([makeManifest({ id: 3 })]);

      fireEvent.click(await screen.findByTitle('Delete'));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Delete Manifest' })
        ).not.toBeInTheDocument()
      );
      expect(api.deleteManifest).not.toHaveBeenCalled();
    });

    /** Opens the Apply dialog of the only manifest on the page. */
    const openApply = async () => {
      fireEvent.click(await screen.findByTitle('Apply to Cluster'));
      return within(
        await screen.findByRole('dialog', { name: 'Apply Manifest' })
      );
    };

    it('asks where a manifest goes before it applies anything', async () => {
      await renderWith([makeManifest({ id: 4 })]);

      const dialog = await openApply();

      expect(api.applyManifest).not.toHaveBeenCalled();
      expect(dialog.getByText('web → kind-dev')).toBeInTheDocument();
      fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      );
      expect(api.applyManifest).not.toHaveBeenCalled();
    });

    it('applies a manifest to the cluster as written', async () => {
      await renderWith([makeManifest({ id: 4 })]);

      const dialog = await openApply();
      fireEvent.click(dialog.getByRole('button', { name: 'Apply' }));

      await waitFor(() =>
        expect(api.applyManifest).toHaveBeenCalledWith(4, {})
      );
      await waitFor(() =>
        expect(mockToast.success).toHaveBeenCalledWith(
          'Manifest applied successfully!'
        )
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByTitle('Apply to Cluster')).not.toBeDisabled();
    });

    it('applies into a namespace, and starts from it the next time', async () => {
      await renderWith([makeManifest({ id: 4 })]);

      let dialog = await openApply();
      fireEvent.click(dialog.getByLabelText(/Into this namespace/));
      fireEvent.change(dialog.getByLabelText('Namespace to apply to'), {
        target: { value: 'team-a' },
      });
      fireEvent.click(dialog.getByLabelText(/Create the namespace/));
      fireEvent.click(dialog.getByRole('button', { name: 'Apply' }));

      await waitFor(() =>
        expect(api.applyManifest).toHaveBeenCalledWith(4, {
          namespace: 'team-a',
          createNamespace: true,
        })
      );
      await waitFor(() =>
        expect(mockToast.success).toHaveBeenCalledWith(
          'Manifest applied to namespace team-a'
        )
      );

      dialog = await openApply();
      expect(dialog.getByLabelText(/Into this namespace/)).toBeChecked();
      expect(dialog.getByLabelText('Namespace to apply to')).toHaveValue(
        'team-a'
      );
      // Creating it was a decision of that apply, not of this one.
      expect(dialog.getByLabelText(/Create the namespace/)).not.toBeChecked();
    });

    it('shows the kubectl error when applying fails, and keeps the dialog', async () => {
      api.applyManifest = vi
        .fn()
        .mockResolvedValue({ success: false, error: 'no cluster' });
      await renderWith([makeManifest({ id: 4 })]);

      const dialog = await openApply();
      fireEvent.click(dialog.getByRole('button', { name: 'Apply' }));

      await waitFor(() =>
        expect(mockToast.error).toHaveBeenCalledWith(
          'Error applying manifest',
          // Its reasons are one per line, which a title does not keep.
          { description: 'no cluster' }
        )
      );
      // The choice can be changed and tried again.
      expect(
        screen.getByRole('dialog', { name: 'Apply Manifest' })
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(dialog.getByRole('button', { name: 'Apply' })).toBeEnabled()
      );
    });

    it('holds the dialog and the card while kubectl runs', async () => {
      type Applied = Awaited<ReturnType<typeof api.applyManifest>>;
      let finish!: (value: Applied) => void;
      api.applyManifest = vi.fn(
        () =>
          new Promise<Applied>((resolve) => {
            finish = resolve;
          })
      );
      await renderWith([makeManifest({ id: 4 })]);

      const dialog = await openApply();
      fireEvent.click(dialog.getByRole('button', { name: 'Apply' }));

      expect(
        await dialog.findByRole('button', { name: 'Applying…' })
      ).toBeDisabled();
      expect(screen.getByTitle('Apply to Cluster')).toBeDisabled();
      // Neither Cancel nor Escape closes it: the answer needs its dialog.
      fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(
        screen.getByRole('dialog', { name: 'Apply Manifest' })
      ).toBeInTheDocument();

      finish({ success: true, data: { stdout: '', stderr: '' } });
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      );
    });

    it('forgets the namespace of a manifest that is deleted', async () => {
      localStorage.setItem(
        'k8s_desktop_manifest_apply_namespaces',
        JSON.stringify({
          byManifest: { '4': 'team-a' },
          byContext: { 'kind-dev': 'team-a' },
        })
      );
      await renderWith([makeManifest({ id: 4 })]);

      fireEvent.click(await screen.findByTitle('Delete'));
      fireEvent.click(
        await screen.findByRole('button', { name: 'Delete Manifest' })
      );

      await waitFor(() => expect(api.deleteManifest).toHaveBeenCalledWith(4));
      await waitFor(() =>
        expect(
          JSON.parse(
            localStorage.getItem('k8s_desktop_manifest_apply_namespaces')!
          ).byManifest
        ).toEqual({})
      );
    });
  });

  describe('folders', () => {
    const prod = makeFolder({ id: 10, name: 'Prod' });
    const staging = makeFolder({ id: 12, name: 'Staging' });

    it('creates a folder in the current location', async () => {
      await renderWith([], []);

      fireEvent.click(
        await screen.findByRole('button', { name: 'New Folder' })
      );
      fireEvent.change(screen.getByLabelText('Folder Name'), {
        target: { value: ' Prod ' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));

      await waitFor(() =>
        expect(api.saveManifestFolder).toHaveBeenCalledWith({
          name: 'Prod',
          parent_id: null,
        })
      );
    });

    it('applies the folder being shown and says what became of each manifest', async () => {
      localStorage.clear();
      api.applyManifestFolder = vi.fn().mockResolvedValue({
        success: true,
        data: {
          context: 'kind-dev',
          outcomes: [
            {
              id: 6,
              name: 'settings',
              applied: true,
              output: 'configmap/settings created',
            },
            {
              id: 5,
              name: 'web',
              applied: false,
              output: 'error: the Deployment "web" is invalid',
            },
          ],
        },
      });
      await renderWith(
        [
          makeManifest({ id: 5, name: 'web', folder_id: 10 }),
          makeManifest({ id: 6, name: 'settings', folder_id: 10 }),
          makeManifest({ id: 7, name: 'loose' }),
        ],
        [prod]
      );

      // At the root there is no folder to apply.
      fireEvent.click(await screen.findByText('Prod'));
      expect(screen.queryByText('loose')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Apply folder' }));
      const dialog = within(
        await screen.findByRole('dialog', { name: 'Apply Folder' })
      );
      expect(dialog.getByText('Prod → kind-dev')).toBeInTheDocument();
      expect(
        within(dialog.getByRole('list', { name: 'Manifests' }))
          .getAllByRole('listitem')
          .map((item) => item.textContent)
      ).toEqual(['settings', 'web']);
      expect(api.applyManifestFolder).not.toHaveBeenCalled();

      fireEvent.click(dialog.getByLabelText(/Into this namespace/));
      fireEvent.change(dialog.getByLabelText('Namespace to apply to'), {
        target: { value: 'team-a' },
      });
      fireEvent.click(
        dialog.getByRole('button', { name: 'Apply 2 manifests' })
      );

      await waitFor(() =>
        expect(api.applyManifestFolder).toHaveBeenCalledWith(10, {
          namespace: 'team-a',
        })
      );
      expect(await dialog.findByRole('status')).toHaveTextContent(
        '1 of 2 manifests could not be applied.'
      );
      expect(dialog.getByText(/the Deployment "web" is invalid/)).toBeVisible();

      fireEvent.click(dialog.getByRole('button', { name: 'Done' }));
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      );
      // The folder starts from that namespace from now on, and so does each
      // of its manifests applied alone.
      expect(
        JSON.parse(
          localStorage.getItem('k8s_desktop_manifest_apply_namespaces')!
        )
      ).toEqual({
        byManifest: { '5': 'team-a', '6': 'team-a' },
        byContext: { 'kind-dev': 'team-a' },
      });
    });

    it('says why a folder with no manifests is not applied', async () => {
      await renderWith([makeManifest({ id: 7, name: 'loose' })], [prod]);
      expect(
        screen.queryByRole('button', { name: 'Apply folder' })
      ).not.toBeInTheDocument();

      fireEvent.click(await screen.findByText('Prod'));
      fireEvent.click(screen.getByRole('button', { name: 'Apply folder' }));

      expect(mockToast.info).toHaveBeenCalledWith(
        'This folder has no manifests to apply'
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('renames a folder', async () => {
      await renderWith([], [prod]);

      fireEvent.click(await screen.findByTitle('Rename Folder'));
      const input = screen.getByLabelText('Folder Name');
      expect(input).toHaveValue('Prod');
      fireEvent.change(input, { target: { value: 'Production' } });
      fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

      await waitFor(() =>
        expect(api.saveManifestFolder).toHaveBeenCalledWith({
          id: 10,
          name: 'Production',
        })
      );
    });

    it('deletes a folder, moving its contents up by default', async () => {
      await renderWith([], [prod]);

      fireEvent.click(await screen.findByTitle('Delete Folder'));
      const dialog = screen.getByRole('dialog');
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Delete Folder' })
      );

      await waitFor(() =>
        expect(api.deleteManifestFolder).toHaveBeenCalledWith(
          10,
          'move-to-parent'
        )
      );
    });

    it('moves a manifest into a folder', async () => {
      await renderWith([makeManifest({ id: 1 })], [prod]);

      fireEvent.click(await screen.findByTitle('Move to Folder'));
      fireEvent.click(screen.getByRole('option', { name: 'Prod' }));
      fireEvent.click(screen.getByRole('button', { name: 'Move Here' }));

      await waitFor(() => expect(api.moveManifest).toHaveBeenCalledWith(1, 10));
    });

    it('moves a folder into another folder', async () => {
      await renderWith([], [prod, staging]);

      fireEvent.click((await screen.findAllByTitle('Move Folder'))[0]);
      // A folder cannot move into itself.
      expect(screen.getByRole('option', { name: 'Prod' })).toBeDisabled();
      fireEvent.click(screen.getByRole('option', { name: 'Staging' }));
      fireEvent.click(screen.getByRole('button', { name: 'Move Here' }));

      await waitFor(() =>
        expect(api.moveManifestFolder).toHaveBeenCalledWith(10, 12)
      );
    });

    it('closes the move dialog without moving', async () => {
      await renderWith([makeManifest({ id: 1 })], [prod]);

      fireEvent.click(await screen.findByTitle('Move to Folder'));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      await waitFor(() =>
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      );
      expect(api.moveManifest).not.toHaveBeenCalled();
    });

    it('opens a folder, shows its manifests and goes back through the breadcrumbs', async () => {
      await renderWith(
        [
          makeManifest({ id: 1, name: 'root-app' }),
          makeManifest({ id: 2, name: 'prod-app', folder_id: 10 }),
        ],
        [prod, makeFolder({ id: 11, name: 'Empty', parent_id: null })]
      );

      expect(await screen.findByText('root-app')).toBeInTheDocument();
      expect(screen.queryByText('prod-app')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Prod'));
      expect(await screen.findByText('prod-app')).toBeInTheDocument();
      expect(screen.queryByText('root-app')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTitle('All Manifests'));
      expect(await screen.findByText('root-app')).toBeInTheDocument();

      fireEvent.click(screen.getByText('Empty'));
      expect(
        await screen.findByText('This folder is empty.')
      ).toBeInTheDocument();
    });

    it('moves manifests and folders dropped on a folder card', async () => {
      const { container } = await renderWith(
        [makeManifest({ id: 1 })],
        [prod, staging]
      );
      await screen.findByText('Prod');
      const prodCard = container.querySelectorAll(
        '.folder-card'
      )[0] as HTMLElement;

      fireEvent.drop(prodCard, {
        dataTransfer: dataTransfer([MANIFEST_DRAG_TYPE], {
          [MANIFEST_DRAG_TYPE]: '1',
        }),
      });
      await waitFor(() => expect(api.moveManifest).toHaveBeenCalledWith(1, 10));

      fireEvent.drop(prodCard, {
        dataTransfer: dataTransfer([FOLDER_DRAG_TYPE], {
          [FOLDER_DRAG_TYPE]: '12',
        }),
      });
      await waitFor(() =>
        expect(api.moveManifestFolder).toHaveBeenCalledWith(12, 10)
      );
    });

    it('moves items dropped on a breadcrumb', async () => {
      await renderWith(
        [makeManifest({ id: 2, folder_id: 10 })],
        [prod, makeFolder({ id: 13, name: 'Inner', parent_id: 10 })]
      );

      fireEvent.click(await screen.findByText('Prod'));
      await screen.findByText('Inner');
      const root = screen.getByTitle('All Manifests');

      fireEvent.drop(root, {
        dataTransfer: dataTransfer([MANIFEST_DRAG_TYPE], {
          [MANIFEST_DRAG_TYPE]: '2',
        }),
      });
      await waitFor(() =>
        expect(api.moveManifest).toHaveBeenCalledWith(2, null)
      );

      fireEvent.drop(root, {
        dataTransfer: dataTransfer([FOLDER_DRAG_TYPE], {
          [FOLDER_DRAG_TYPE]: '13',
        }),
      });
      await waitFor(() =>
        expect(api.moveManifestFolder).toHaveBeenCalledWith(13, null)
      );
    });
  });
});
