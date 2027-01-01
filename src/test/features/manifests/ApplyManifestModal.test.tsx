import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ApiProvider } from '../../../services/api-context';
import { ClusterProvider } from '../../../features/clusters/ClusterContext';
import { createMockElectronAPI } from '../../utils/mocks';
import { ApplyManifestModal } from '../../../features/manifests/ApplyManifestModal';
import { namespaceProblem } from '../../../features/manifests/NamespaceChoice';
import type { Manifest } from '../../../types.d';

/**
 * The dialog that asks where a manifest goes: what it starts from, what it
 * hands over, and what it says about the namespace typed.
 */

const manifest: Manifest = {
  id: 5,
  name: 'web',
  cluster_context: 'kind-dev',
  content: 'kind: ConfigMap',
  folder_id: null,
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
};

const NOTHING = { chosen: null, suggested: '' };

describe('ApplyManifestModal', () => {
  let api: ReturnType<typeof createMockElectronAPI>;
  const onApply = vi.fn();
  const onClose = vi.fn();

  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider api={api}>
      <ClusterProvider>{children}</ClusterProvider>
    </ApiProvider>
  );

  function open(props: Partial<Parameters<typeof ApplyManifestModal>[0]> = {}) {
    return render(
      <ApplyManifestModal
        manifest={manifest}
        recalled={NOTHING}
        running={false}
        onClose={onClose}
        onApply={onApply}
        {...props}
      />,
      { wrapper }
    );
  }

  const asWritten = () => screen.getByLabelText(/As written in the manifest/);
  const intoNamespace = () => screen.getByLabelText(/Into this namespace/);
  const field = () => screen.getByLabelText('Namespace to apply to');
  const create = () => screen.getByLabelText(/Create the namespace/);
  const applyButton = () => screen.getByRole('button', { name: /^Appl/ });
  const note = () => document.querySelector('.apply-modal__note')!;
  const type = (value: string) =>
    fireEvent.change(field(), { target: { value } });

  /** The namespaces have arrived: the suggestions are in the list. */
  const listed = (count: number) =>
    waitFor(() =>
      expect(document.querySelectorAll('datalist option')).toHaveLength(count)
    );

  beforeEach(() => {
    vi.clearAllMocks();
    api = createMockElectronAPI({
      getNamespaces: vi
        .fn()
        .mockResolvedValue({ success: true, data: ['default', 'team-a'] }),
    });
  });

  it('says what is applied and where, and starts from "as written"', async () => {
    open();
    await listed(2);

    expect(screen.getByRole('dialog')).toHaveTextContent('web → kind-dev');
    expect(asWritten()).toBeChecked();
    expect(intoNamespace()).not.toBeChecked();
    expect(field()).toBeDisabled();
    expect(create()).toBeDisabled();
    expect(applyButton()).toBeEnabled();
    expect(applyButton()).toHaveFocus();
    expect(api.getNamespaces).toHaveBeenCalledWith('kind-dev');
  });

  it('applies as written with no options', async () => {
    open();
    await listed(2);

    fireEvent.click(applyButton());

    expect(onApply).toHaveBeenCalledWith({});
  });

  it('applies into the namespace typed, trimmed', async () => {
    open();
    await listed(2);
    fireEvent.click(intoNamespace());
    type('  team-a ');

    fireEvent.click(applyButton());

    expect(onApply).toHaveBeenCalledWith({ namespace: 'team-a' });
    expect(note()).toHaveTextContent('');
  });

  it('asks for the namespace to be created only when the box is ticked', async () => {
    open();
    await listed(2);
    fireEvent.click(intoNamespace());
    type('fresh');
    expect(note()).toHaveTextContent(
      'This cluster has no namespace "fresh" yet.'
    );

    fireEvent.click(create());
    fireEvent.click(applyButton());

    expect(onApply).toHaveBeenCalledWith({
      namespace: 'fresh',
      createNamespace: true,
    });
  });

  it('applies with Enter from the namespace field', async () => {
    open();
    await listed(2);
    fireEvent.click(intoNamespace());
    type('team-a');

    fireEvent.keyDown(field(), { key: 'a' });
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: 'Enter' });

    expect(onApply).toHaveBeenCalledWith({ namespace: 'team-a' });
  });

  it('does not apply into a namespace until one is typed', async () => {
    open();
    await listed(2);
    fireEvent.click(intoNamespace());

    expect(applyButton()).toBeDisabled();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onApply).not.toHaveBeenCalled();
    expect(note()).toHaveTextContent('');
  });

  it.each([
    ['Team_A', /Lowercase letters, digits and hyphens/],
    ['-team', /Lowercase letters, digits and hyphens/],
    ['a'.repeat(64), /at most 63 characters/],
    ['all', /"all" stands for every namespace/],
  ])('refuses %s as a namespace and says why', async (name, reason) => {
    open();
    await listed(2);
    fireEvent.click(intoNamespace());
    type(name);

    expect(note()).toHaveTextContent(reason);
    expect(note()).toHaveAttribute('role', 'alert');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(applyButton()).toBeDisabled();
  });

  it('goes back to "as written" with a wrong name still in the field', async () => {
    open();
    await listed(2);
    fireEvent.click(intoNamespace());
    type('Not Valid');
    fireEvent.click(asWritten());

    expect(note()).toHaveTextContent('');
    expect(field()).not.toHaveAttribute('aria-invalid');
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith({});
  });

  it('starts from the namespace this manifest went to last time', async () => {
    open({ recalled: { chosen: 'team-a', suggested: 'other' } });
    await listed(2);

    expect(intoNamespace()).toBeChecked();
    expect(field()).toHaveValue('team-a');
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith({ namespace: 'team-a' });
  });

  it('offers the last namespace of the cluster without choosing it', async () => {
    open({ recalled: { chosen: null, suggested: 'team-a' } });
    await listed(2);

    expect(asWritten()).toBeChecked();
    expect(field()).toHaveValue('team-a');
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith({});
  });

  const unlisted: [string, () => Promise<{ success: false; error: string }>][] =
    [
      [
        'the cluster refuses the list',
        () => Promise.resolve({ success: false, error: 'forbidden' }),
      ],
      ['the request itself fails', () => Promise.reject(new Error('gone'))],
    ];

  it.each(unlisted)(
    'still takes a typed namespace when %s',
    async (_what, answer) => {
      api.getNamespaces = vi.fn(answer);
      open();
      fireEvent.click(intoNamespace());
      type('team-b');

      await waitFor(() =>
        expect(note()).toHaveTextContent(
          'The namespaces of this cluster could not be listed; type the name.'
        )
      );
      expect(note()).not.toHaveAttribute('role');
      fireEvent.click(applyButton());
      expect(onApply).toHaveBeenCalledWith({ namespace: 'team-b' });
    }
  );

  it('says nothing about a name while the list is on its way', () => {
    api.getNamespaces = vi.fn(() => new Promise<never>(() => {}));
    open();
    fireEvent.click(intoNamespace());
    type('fresh');

    expect(note()).toHaveTextContent('');
  });

  it('locks its choices and its button while kubectl runs', async () => {
    open({ running: true });
    await listed(2);

    expect(screen.getByRole('button', { name: 'Applying…' })).toBeDisabled();
    expect(asWritten()).toBeDisabled();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onApply).not.toHaveBeenCalled();
  });

  it('closes from Cancel', async () => {
    open();
    await listed(2);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('drops the list of a cluster it is no longer open for', async () => {
    let answer!: (value: { success: true; data: string[] }) => void;
    api.getNamespaces = vi.fn(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    const { unmount } = open();
    unmount();

    // A late answer must not write state on a dialog that is gone.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    answer({ success: true, data: ['default'] });
    await Promise.resolve();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('drops a late failure of the list too', async () => {
    let fail!: (reason: Error) => void;
    api.getNamespaces = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        })
    );
    const { unmount } = open();
    unmount();

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    fail(new Error('late'));
    await Promise.resolve();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('namespaceProblem', () => {
  it.each(['a', 'team-a', 'ns1', 'a'.repeat(63)])('accepts %s', (name) => {
    expect(namespaceProblem(name)).toBeNull();
  });

  it('has nothing to say about an empty field', () => {
    expect(namespaceProblem('')).toBeNull();
  });
});
