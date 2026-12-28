import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useNameSearch } from '../../../features/clusters/useNameSearch';
import type { ResourceType } from '../../../lib/resources/resource-types';
import type { K8sResource } from '../../../types/k8s-types';

const rows = (...names: string[]) =>
  names.map((name) => ({ metadata: { name } }) as K8sResource);

describe('useNameSearch', () => {
  const start = {
    context: 'kind-dev' as string | undefined,
    type: 'pods' as ResourceType,
    items: rows('web-1', 'db-0'),
  };
  const renderSearch = () =>
    renderHook((p) => useNameSearch(p.context, p.type, p.items), {
      initialProps: start,
    });

  it('narrows the rows to the text, and follows the ones a refresh brings', () => {
    const { result, rerender } = renderSearch();
    expect(result.current.matches).toBe(start.items);

    act(() => result.current.setText(' web '));
    expect(result.current.text).toBe(' web ');
    expect(result.current.applied).toBe('web');
    expect(result.current.matches).toEqual(rows('web-1'));

    rerender({ ...start, items: rows('web-1', 'web-2', 'db-0') });
    expect(result.current.matches).toEqual(rows('web-1', 'web-2'));
  });

  it('keeps the text on another tab', () => {
    const { result, rerender } = renderSearch();
    act(() => result.current.setText('web'));
    rerender({ ...start, type: 'services', items: rows('web', 'kubernetes') });
    expect(result.current.text).toBe('web');
    expect(result.current.matches).toEqual(rows('web'));
  });

  it('starts empty on another cluster', () => {
    const { result, rerender } = renderSearch();
    act(() => result.current.setText('web'));
    rerender({ ...start, context: 'kind-other' });
    expect(result.current.text).toBe('');
    expect(result.current.matches).toBe(start.items);
  });
});
