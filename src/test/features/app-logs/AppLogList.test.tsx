import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  act,
} from '@testing-library/react';
import { AppLogList } from '../../../features/app-logs/AppLogList';
import type { AppLogRow } from '../../../features/app-logs/useAppLogs';

const row = (id: number, overrides: Partial<AppLogRow> = {}): AppLogRow => ({
  id,
  time: '2026-12-20 14:18:09.580',
  level: 'info',
  source: 'Main',
  message: `message ${id}`,
  ...overrides,
});

const WITH_STACK = row(1, {
  level: 'error',
  message: 'Failed',
  details: '    at activate (index.js:1:1)',
});

describe('AppLogList', () => {
  let resized: () => void;
  const disconnect = vi.fn();

  beforeEach(() => {
    disconnect.mockClear();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe = vi.fn();
        disconnect = disconnect;
      }
    );
  });

  afterEach(() => {
    // Unmount first: React may still have effects of the last render to run,
    // and the list makes a ResizeObserver in one (see AppLogs.test.tsx).
    cleanup();
    vi.unstubAllGlobals();
  });

  /** jsdom lays nothing out: the scroll box gets its sizes by hand. */
  function scrollBox(sizes: { scrollHeight: number; clientHeight: number }) {
    const box = screen.getByRole('region', { name: 'Log entries' });
    for (const [name, value] of Object.entries(sizes)) {
      Object.defineProperty(box, name, { value, configurable: true });
    }
    return box;
  }

  it('shows time, level, source and message of each entry', () => {
    render(<AppLogList rows={[row(1), WITH_STACK]} query="" />);
    const [first, second] = screen.getAllByTestId('app-log-entry');
    expect(first).toHaveTextContent('14:18:09.580infoMainmessage 1');
    expect(second).toHaveTextContent('error');
    expect(second).toHaveClass('app-logs__entry--error');
  });

  it('puts the date above the first entry of each day', () => {
    render(
      <AppLogList
        rows={[
          row(1, { time: '2026-12-19 23:59:59.999' }),
          row(2),
          row(3, { time: '2026-12-20 15:00:00.000' }),
        ]}
        query=""
      />
    );
    expect(
      screen.getAllByText(/December 2026/).map((day) => day.textContent)
    ).toEqual([
      expect.stringMatching(/^Saturday,? 19 December 2026$/),
      expect.stringMatching(/^Sunday,? 20 December 2026$/),
    ]);
  });

  it('shows the rest of an entry on request', () => {
    render(<AppLogList rows={[row(0), WITH_STACK]} query="" />);
    expect(screen.queryByText(/index\.js/)).toBeNull();

    // Only the entry that has more to show gets a button.
    const toggle = screen.getByRole('button', { name: 'Show details' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByText(/index\.js/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hide details' }));
    expect(screen.queryByText(/index\.js/)).toBeNull();
  });

  it('opens an entry whose match would be hidden, and lets it be closed', () => {
    render(<AppLogList rows={[WITH_STACK]} query="index.js" />);
    const [entry] = screen.getAllByTestId('app-log-entry');
    expect(within(entry).getByText(/index\.js/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hide details' }));
    expect(screen.queryByText(/index\.js/)).toBeNull();
  });

  it('stays at the newest entry until the user scrolls up', () => {
    render(<AppLogList rows={[row(1)]} query="" />);
    const box = scrollBox({ scrollHeight: 1000, clientHeight: 200 });
    act(() => resized());
    expect(box.scrollTop).toBe(1000);
    fireEvent.scroll(box);

    // More content below is not the user leaving.
    box.scrollTop = 1000;
    scrollBox({ scrollHeight: 2000, clientHeight: 200 });
    fireEvent.scroll(box);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    act(() => resized());
    expect(box.scrollTop).toBe(2000);
    fireEvent.scroll(box);

    box.scrollTop = 500;
    fireEvent.scroll(box);
    act(() => resized());
    expect(box.scrollTop).toBe(500);

    fireEvent.click(screen.getByRole('button', { name: 'Jump to latest' }));
    expect(box.scrollTop).toBe(2000);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });

  it('is pinned again when the user scrolls back to the end', () => {
    render(<AppLogList rows={[row(1)]} query="" />);
    const box = scrollBox({ scrollHeight: 1000, clientHeight: 200 });
    box.scrollTop = 800;
    fireEvent.scroll(box);
    box.scrollTop = 100;
    fireEvent.scroll(box);
    expect(
      screen.getByRole('button', { name: 'Jump to latest' })
    ).toBeInTheDocument();
    box.scrollTop = 790;
    fireEvent.scroll(box);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });

  it('does not scroll away from an entry that was just opened', () => {
    render(<AppLogList rows={[WITH_STACK]} query="" />);
    const box = scrollBox({ scrollHeight: 1000, clientHeight: 200 });
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }));
    act(() => resized());
    expect(box.scrollTop).toBe(0);
  });

  it('stops observing when it closes', () => {
    render(<AppLogList rows={[row(1)]} query="" />).unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
