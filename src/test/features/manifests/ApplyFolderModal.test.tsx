import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { ApiProvider } from '../../../services/api-context';
import { ClusterProvider } from '../../../features/clusters/ClusterContext';
import { createMockElectronAPI } from '../../utils/mocks';
import { ApplyFolderModal } from '../../../features/manifests/ApplyFolderModal';
import type { Manifest, ManifestFolder } from '../../../types.d';

/**
 * The dialog of a folder: what it is about to apply, what it hands over, and
 * what it shows once every manifest has its answer.
 */

const folder: ManifestFolder = {
  id: 7,
  name: 'shop',
  parent_id: null,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
};

const manifest = (id: number, name: string): Manifest => ({
  id,
  name,
  cluster_context: 'kind-dev',
  content: 'kind: ConfigMap',
  folder_id: 7,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
});

const three = [
  manifest(1, 'settings.yaml'),
  manifest(2, 'web-deployment.yaml'),
  manifest(3, 'web-service.yaml'),
];

describe('ApplyFolderModal', () => {
  let api: ReturnType<typeof createMockElectronAPI>;
  const onApply = vi.fn();
  const onClose = vi.fn();

  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider api={api}>
      <ClusterProvider>{children}</ClusterProvider>
    </ApiProvider>
  );

  function open(props: Partial<Parameters<typeof ApplyFolderModal>[0]> = {}) {
    return render(
      <ApplyFolderModal
        folder={folder}
        manifests={three}
        recalled={{ chosen: null, suggested: '' }}
        running={false}
        outcomes={null}
        onClose={onClose}
        onApply={onApply}
        {...props}
      />,
      { wrapper }
    );
  }

  const listed = () =>
    waitFor(() =>
      expect(document.querySelectorAll('datalist option')).toHaveLength(2)
    );

  beforeEach(() => {
    vi.clearAllMocks();
    api = createMockElectronAPI({
      getNamespaces: vi
        .fn()
        .mockResolvedValue({ success: true, data: ['default', 'team-a'] }),
    });
  });

  it('says which manifests it is about to apply, and to which cluster', async () => {
    open();
    await listed();

    const dialog = screen.getByRole('dialog', { name: 'Apply Folder' });
    expect(dialog).toHaveTextContent('shop → kind-dev');
    expect(
      within(screen.getByRole('list', { name: 'Manifests' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['settings.yaml', 'web-deployment.yaml', 'web-service.yaml']);
    expect(dialog).toHaveTextContent('Subfolders are not included.');
    expect(api.getNamespaces).toHaveBeenCalledWith('kind-dev');
    expect(
      screen.getByRole('button', { name: 'Apply 3 manifests' })
    ).toHaveFocus();
  });

  it('counts a single manifest as one', async () => {
    open({ manifests: three.slice(0, 1) });
    await listed();

    expect(screen.getByRole('dialog')).toHaveTextContent(
      '1 manifest of this folder'
    );
    expect(
      screen.getByRole('button', { name: 'Apply 1 manifest' })
    ).toBeEnabled();
  });

  it('applies as written with no options', async () => {
    open();
    await listed();

    fireEvent.click(screen.getByRole('button', { name: 'Apply 3 manifests' }));

    expect(onApply).toHaveBeenCalledWith({});
  });

  it('asks for a context when no manifest has one, and not when one of them does', async () => {
    api.getClusters.mockResolvedValue({
      success: true,
      data: ['kind-dev', 'prod'],
    });
    const none = three.map((m) => ({ ...m, cluster_context: '' }));
    const { unmount } = open({ manifests: none });
    const apply = () =>
      screen.getByRole('button', { name: 'Apply 3 manifests' });
    await screen.findByRole('option', { name: 'prod' });
    expect(apply()).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Context to apply to'), {
      target: { value: 'prod' },
    });
    await listed();
    fireEvent.click(apply());
    expect(onApply).toHaveBeenCalledWith({ contextName: 'prod' });
    unmount();

    open({ manifests: [...none.slice(1), ...three.slice(0, 1)] });
    await listed();
    expect(screen.getByRole('dialog')).toHaveTextContent('shop → kind-dev');
    expect(screen.queryByLabelText('Context to apply to')).toBeNull();
  });

  it('applies into the namespace chosen, from the button and with Enter', async () => {
    open();
    await listed();
    fireEvent.click(screen.getByLabelText(/Into this namespace/));
    const field = screen.getByLabelText('Namespace to apply to');

    // Nothing typed yet: there is nowhere to apply to.
    expect(
      screen.getByRole('button', { name: 'Apply 3 manifests' })
    ).toBeDisabled();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onApply).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: 'fresh' } });
    fireEvent.click(screen.getByLabelText(/Create the namespace/));
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Apply 3 manifests' }));

    expect(onApply.mock.calls).toEqual([
      [{ namespace: 'fresh', createNamespace: true }],
      [{ namespace: 'fresh', createNamespace: true }],
    ]);
  });

  it('starts from the namespace the folder went to last time', async () => {
    open({ recalled: { chosen: 'team-a', suggested: 'team-a' } });
    await listed();

    expect(screen.getByLabelText(/Into this namespace/)).toBeChecked();
    expect(screen.getByLabelText('Namespace to apply to')).toHaveValue(
      'team-a'
    );
  });

  it('holds everything while kubectl runs', async () => {
    open({ running: true });
    await listed();

    const button = screen.getByRole('button', { name: 'Applying…' });
    expect(button).toBeDisabled();
    expect(screen.getByLabelText(/As written in the manifest/)).toBeDisabled();
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByLabelText('Namespace to apply to'), {
      key: 'Enter',
    });
    expect(onApply).not.toHaveBeenCalled();
  });

  it('shows what became of each manifest once they are applied', () => {
    open({
      outcomes: [
        {
          id: 1,
          name: 'settings.yaml',
          applied: true,
          output: 'configmap/settings created',
        },
        { id: 3, name: 'web-service.yaml', applied: true, output: '' },
      ],
    });

    expect(screen.getByRole('status')).toHaveTextContent(
      '2 manifests applied.'
    );
    const results = within(
      screen.getByRole('list', { name: 'Result of each manifest' })
    ).getAllByRole('listitem');
    expect(results.map((item) => item.textContent)).toEqual([
      'settings.yamlconfigmap/settings created',
      'web-service.yaml',
    ]);
    expect(screen.getAllByLabelText('Applied')).toHaveLength(2);
    // The choice is over: no list of manifests, no namespace, one way out.
    expect(screen.queryByLabelText(/Into this namespace/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Apply/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says how many could not be applied, and why each', () => {
    open({
      outcomes: [
        {
          id: 1,
          name: 'settings.yaml',
          applied: true,
          output: 'configmap/settings created',
        },
        {
          id: 2,
          name: 'web-deployment.yaml',
          applied: false,
          output: 'error: the Deployment "web" is invalid',
        },
      ],
    });

    expect(screen.getByRole('status')).toHaveTextContent(
      '1 of 2 manifests could not be applied.'
    );
    const failed = screen.getByLabelText('Not applied').closest('li')!;
    expect(failed).toHaveClass('apply-modal__outcome--failed');
    expect(failed).toHaveTextContent('the Deployment "web" is invalid');
  });

  it('closes from Cancel before anything is applied', async () => {
    open();
    await listed();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
  });
});
