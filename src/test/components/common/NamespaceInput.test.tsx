import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { createMockElectronAPI } from '../../utils/mocks';
import { NamespaceSelector } from '../../../components/cluster/NamespaceSelector';
import { useNamespaces } from '../../../hooks';
import { ApiProvider } from '../../../services/api-context';
import type { Result } from '../../../types/result';

/** Who may not list the namespaces of a cluster can type the one they have. */

const onChange = vi.fn();

function Selector({ initial = 'all' }: { initial?: string }) {
  const [namespace, setNamespace] = useState(initial);
  return (
    <>
      <NamespaceSelector
        namespaces={[]}
        mustType
        selectedNamespace={namespace}
        onNamespaceChange={(next) => {
          onChange(next);
          setNamespace(next);
        }}
      />
      <button onClick={() => setNamespace('other')}>Another cluster</button>
    </>
  );
}

const field = () => screen.getByRole('textbox', { name: 'Namespace Selector' });

describe('a namespace that is typed', () => {
  beforeEach(() => onChange.mockClear());

  it('is taken with Enter, and not with each letter', async () => {
    render(<Selector />);
    expect(field()).toHaveValue('');

    await userEvent.type(field(), ' team-a');
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('team-a');
    expect(field()).toHaveValue('team-a');

    await userEvent.tab();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('is taken on leaving the field, and is every one when it is empty', async () => {
    render(<Selector initial="team-a" />);
    await userEvent.clear(field());
    await userEvent.tab();
    expect(onChange).toHaveBeenCalledExactlyOnceWith('all');
  });

  it('changes with the cluster, over what was half typed', async () => {
    render(<Selector initial="team-a" />);
    await userEvent.type(field(), '-and-more');
    await userEvent.click(
      screen.getByRole('button', { name: 'Another cluster' })
    );
    expect(field()).toHaveValue('other');
  });
});

describe('useNamespaces', () => {
  const forbidden =
    'Error from server (Forbidden): namespaces is forbidden: User "dev" cannot list resource "namespaces" in API group "" at the cluster scope';

  it.each<[string, Result<string[]>, boolean]>([
    ['who may not list them', { success: false, error: forbidden }, true],
    [
      'a cluster that does not answer',
      { success: false, error: 'The connection was refused' },
      false,
    ],
    ['a list', { success: true, data: ['default'] }, false],
  ])('says whether one has to be typed: %s', async (_who, answer, mustType) => {
    const api = createMockElectronAPI();
    api.getNamespaces.mockResolvedValue(answer);
    const { result } = renderHook(() => useNamespaces('prod'), {
      wrapper: ({ children }) => (
        <ApiProvider api={api}>{children}</ApiProvider>
      ),
    });
    expect(result.current.mustType).toBe(false);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.mustType).toBe(mustType);
  });
});
