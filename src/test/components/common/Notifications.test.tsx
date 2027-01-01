import { act, fireEvent, screen } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Notifications } from '../../../components/common/Notifications';
import { render } from '../../utils';

// The setup of the tests has a mock of it, and here it is what is tested.
vi.unmock('sonner');

const shown = () =>
  screen
    .queryAllByRole('listitem')
    .map((item) => item.textContent)
    .sort();
const list = () => screen.getByRole('list');
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('Notifications', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    render(
      <>
        <Notifications />
        <main>Page</main>
      </>
    );
    for (const text of ['one', 'two', 'three']) toast(text);
    await wait(100);
    expect(shown()).toEqual(['one', 'three', 'two']);
  });

  afterEach(async () => {
    toast.dismiss();
    await wait(1000);
    vi.useRealTimers();
  });

  /** As the browser does: nothing says that the pointer has left. */
  const closeUnderPointer = async (text: string) => {
    fireEvent.mouseEnter(list());
    fireEvent.click(
      screen
        .getByText(text)
        .closest('li')!
        .querySelector('[data-close-button]')!
    );
    await wait(1000);
    expect(shown()).not.toContain(text);
  };

  it('go when one was closed and the pointer is on the page', async () => {
    await closeUnderPointer('one');
    fireEvent.mouseOver(screen.getByRole('main'));
    await wait(5000);
    expect(shown()).toEqual([]);
  });

  it('show each reason on a line of its own', async () => {
    toast.error('Failed to apply', { description: 'first\nsecond' });
    await wait(100);
    expect(screen.getByText(/first/)).toHaveClass('notification__description');
  });

  it('come after the page, and say how tall the one in front is', () => {
    // Notifications.scss counts on both. The name is of sonner.
    expect(screen.getByRole('main').compareDocumentPosition(list())).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(list().style.getPropertyValue('--front-toast-height')).toMatch(
      /^\d+px$/
    );
  });

  it('wait while the pointer is still on another one', async () => {
    await closeUnderPointer('one');
    fireEvent.mouseOver(screen.getByText('two'));
    await wait(60_000);
    expect(shown()).toEqual(['three', 'two']);
  });

  it('wait while the keyboard is on them, wherever the pointer goes', async () => {
    fireEvent.keyDown(document, { altKey: true, code: 'KeyT' });
    expect(list()).toHaveFocus();
    fireEvent.mouseOver(screen.getByRole('main'));
    await wait(60_000);
    expect(shown()).toEqual(['one', 'three', 'two']);
  });
});
