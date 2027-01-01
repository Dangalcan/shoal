import { useState, createElement as h } from 'react';
import type { ReactNode } from 'react';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { takeReactMistakes } from './react-mistakes';

// Each case has components of its own: React says some of these once for each.
const MISTAKES: [string, () => ReactNode, string][] = [
  [
    'a list without keys',
    function NoKeys() {
      return h('ul', null, [h('li'), h('li')]);
    },
    'unique "key" prop',
  ],
  [
    'a key that is there twice',
    function SameKey() {
      return h('ul', null, [h('li', { key: 'a' }), h('li', { key: 'a' })]);
    },
    'two children with the same key',
  ],
  [
    'an element that HTML does not allow there',
    function Nested() {
      return h('p', null, h('div'));
    },
    'cannot be a descendant of <p>',
  ],
  [
    'a value that is not a number',
    function NotANumber() {
      return h('input', { value: NaN, onChange: () => {} });
    },
    'Received NaN',
  ],
  [
    'a property that does not exist',
    function Unknown() {
      return h('div', { tabindex: 0 });
    },
    'Invalid DOM property `tabindex`',
  ],
  [
    'a field that nobody can change',
    function ReadOnly() {
      return h('input', { value: 'a' });
    },
    'without an `onChange` handler',
  ],
];

describe('what React says is wrong', () => {
  it.each(MISTAKES)('is kept: %s', (_what, Component, message) => {
    render(h(Component));
    // Taken here, so that this test does not fail for them.
    expect(takeReactMistakes()).toEqual([expect.stringContaining(message)]);
    expect(takeReactMistakes()).toEqual([]);
  });

  it('is kept: an update that the test does not wait for', async () => {
    let count: (value: number) => void = () => {};
    function Counter() {
      const [value, setValue] = useState(0);
      count = setValue;
      return h('b', null, value);
    }
    const { container } = render(h(Counter));
    count(1);
    await waitFor(() => expect(container).toHaveTextContent('1'));
    expect(takeReactMistakes()).toEqual([
      expect.stringContaining('not wrapped in act('),
    ]);
  });

  it('leaves out what the app writes', () => {
    console.error('Failed to fetch clusters: a "key" prop');
    expect(takeReactMistakes()).toEqual([]);
  });
});
