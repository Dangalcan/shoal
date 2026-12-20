import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import {
  applyChunk,
  LOG_POLL_MS,
  MAX_LOG_ROWS,
  NO_LOG_ROWS,
  useAppLogs,
} from '../../../features/app-logs/useAppLogs';
import { ApiProvider } from '../../../services/api-context';
import { createMockElectronAPI } from '../../utils/mocks';
import type { AppLogChunk, AppLogEntry } from '../../../types.d';

const entry = (message: string): AppLogEntry => ({
  time: '2026-12-20 14:18:09.580',
  level: 'info',
  source: 'Main',
  message,
});

const chunk = (
  messages: string[],
  overrides: Partial<AppLogChunk> = {}
): { success: true; data: AppLogChunk } => ({
  success: true,
  data: {
    entries: messages.map(entry),
    cursor: { fileId: '1', offset: 100 },
    reset: false,
    truncated: false,
    ...overrides,
  },
});

describe('applyChunk', () => {
  it('adds entries at the end with ids of their own', () => {
    const first = applyChunk(
      NO_LOG_ROWS,
      chunk(['a', 'b'], { reset: true, truncated: true }).data
    );
    const second = applyChunk(first, chunk(['c']).data);
    expect(second.rows.map(({ id, message }) => [id, message])).toEqual([
      [0, 'a'],
      [1, 'b'],
      [2, 'c'],
    ]);
    expect(second.truncated).toBe(true);
  });

  it('returns the same state when nothing was written', () => {
    const state = applyChunk(NO_LOG_ROWS, chunk(['a']).data);
    expect(applyChunk(state, chunk([]).data)).toBe(state);
  });

  it('replaces the rows after a rotation, without reusing ids', () => {
    const state = applyChunk(NO_LOG_ROWS, chunk(['a']).data);
    const after = applyChunk(state, chunk(['b'], { reset: true }).data);
    expect(after.rows.map(({ id, message }) => [id, message])).toEqual([
      [1, 'b'],
    ]);
  });

  it('drops the oldest rows over the limit and says so', () => {
    const many = Array.from({ length: MAX_LOG_ROWS }, (_, i) => `n${i}`);
    const full = applyChunk(NO_LOG_ROWS, chunk(many).data);
    expect(full.truncated).toBe(false);
    const over = applyChunk(full, chunk(['last']).data);
    expect(over.rows).toHaveLength(MAX_LOG_ROWS);
    expect(over.rows[0].message).toBe('n1');
    expect(over.truncated).toBe(true);
  });
});

describe('useAppLogs', () => {
  let api: ReturnType<typeof createMockElectronAPI>;
  let hidden = false;

  const renderLogs = () =>
    renderHook(() => useAppLogs(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ApiProvider api={api}>{children}</ApiProvider>
      ),
    });
  /** Lets `ms` pass and the reads it starts answer. */
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    api = createMockElectronAPI();
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reads the log and then what was written since', async () => {
    api.readAppLogs
      .mockResolvedValueOnce(chunk(['a'], { reset: true }))
      .mockResolvedValueOnce(
        chunk(['b'], { cursor: { fileId: '1', offset: 200 } })
      )
      .mockResolvedValue(chunk([], { cursor: { fileId: '1', offset: 200 } }));
    const { result } = renderLogs();
    expect(result.current.loaded).toBe(false);

    await pass(0);
    expect(result.current.loaded).toBe(true);
    expect(result.current.rows.map((row) => row.message)).toEqual(['a']);
    expect(api.readAppLogs).toHaveBeenLastCalledWith(undefined);

    await pass(LOG_POLL_MS);
    expect(result.current.rows.map((row) => row.message)).toEqual(['a', 'b']);
    expect(api.readAppLogs).toHaveBeenLastCalledWith({
      fileId: '1',
      offset: 100,
    });

    await pass(LOG_POLL_MS);
    expect(api.readAppLogs).toHaveBeenLastCalledWith({
      fileId: '1',
      offset: 200,
    });
  });

  it('waits for a slow read instead of starting another', async () => {
    let answer: (value: ReturnType<typeof chunk>) => void = () => {};
    api.readAppLogs.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    renderLogs();
    await pass(LOG_POLL_MS * 5);
    expect(api.readAppLogs).toHaveBeenCalledTimes(1);

    answer(chunk(['a'], { reset: true }));
    await pass(LOG_POLL_MS);
    expect(api.readAppLogs).toHaveBeenCalledTimes(2);
  });

  it('stops after a failure until asked to retry', async () => {
    api.readAppLogs
      .mockResolvedValueOnce(chunk(['a'], { reset: true }))
      .mockResolvedValueOnce({ success: false, error: 'EACCES' })
      .mockResolvedValue(chunk(['b']));
    const { result } = renderLogs();
    await pass(LOG_POLL_MS);
    expect(result.current.error).toBe('EACCES');
    expect(result.current.rows).toHaveLength(1);

    // Each failure is a new line in the log: no second attempt on its own.
    await pass(LOG_POLL_MS * 10);
    expect(api.readAppLogs).toHaveBeenCalledTimes(2);

    act(() => result.current.retry());
    await pass(0);
    expect(result.current.error).toBeNull();
    expect(result.current.rows.map((row) => row.message)).toEqual(['a', 'b']);
  });

  it('reports a bridge that rejects', async () => {
    api.readAppLogs.mockRejectedValueOnce(new Error('ipc closed'));
    const { result } = renderLogs();
    await pass(0);
    expect(result.current).toMatchObject({ loaded: true, error: 'ipc closed' });

    api.readAppLogs.mockRejectedValueOnce('gone');
    act(() => result.current.retry());
    await pass(0);
    expect(result.current.error).toBe('gone');
  });

  it('starts over on reload, paused or not', async () => {
    api.readAppLogs
      .mockResolvedValueOnce(chunk(['a'], { reset: true }))
      .mockResolvedValue(chunk(['deleted'], { reset: true }));
    const { result } = renderLogs();
    await pass(0);
    act(() => result.current.setLive(false));
    act(() => result.current.reload());
    await pass(0);
    expect(api.readAppLogs).toHaveBeenLastCalledWith(undefined);
    expect(result.current.rows.map((row) => row.message)).toEqual(['deleted']);
  });

  it('reads nothing while paused and catches up when live again', async () => {
    api.readAppLogs.mockResolvedValue(chunk(['a'], { reset: true }));
    const { result } = renderLogs();
    await pass(0);
    act(() => result.current.setLive(false));
    await pass(LOG_POLL_MS * 5);
    expect(api.readAppLogs).toHaveBeenCalledTimes(1);

    act(() => result.current.setLive(true));
    await pass(0);
    expect(api.readAppLogs).toHaveBeenCalledTimes(2);
    expect(api.readAppLogs).toHaveBeenLastCalledWith({
      fileId: '1',
      offset: 100,
    });
  });

  it('still loads the log when paused before the first answer', async () => {
    api.readAppLogs.mockResolvedValue(chunk(['a'], { reset: true }));
    const { result } = renderLogs();
    act(() => result.current.setLive(false));
    await pass(LOG_POLL_MS * 5);
    expect(result.current.rows).toHaveLength(1);
    // The first answer was for the live effect and was dropped.
    expect(api.readAppLogs).toHaveBeenCalledTimes(2);
  });

  it('retries once while paused', async () => {
    api.readAppLogs
      .mockResolvedValueOnce(chunk(['a'], { reset: true }))
      .mockResolvedValueOnce({ success: false, error: 'EACCES' })
      .mockResolvedValue(chunk(['b']));
    const { result } = renderLogs();
    await pass(LOG_POLL_MS);
    act(() => result.current.setLive(false));
    act(() => result.current.retry());
    await pass(LOG_POLL_MS * 5);
    expect(result.current.error).toBeNull();
    expect(api.readAppLogs).toHaveBeenCalledTimes(3);
  });

  it('reads nothing while the window is hidden', async () => {
    hidden = true;
    renderLogs();
    await pass(LOG_POLL_MS * 3);
    expect(api.readAppLogs).not.toHaveBeenCalled();

    hidden = false;
    await pass(LOG_POLL_MS);
    expect(api.readAppLogs).toHaveBeenCalledTimes(1);
  });

  it('stops when the page closes, and ignores a late answer', async () => {
    const rejected = vi.fn();
    api.readAppLogs.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejected.mockImplementation(() => reject(new Error('late')));
      })
    );
    const { result, unmount } = renderLogs();
    unmount();
    rejected();
    await pass(LOG_POLL_MS * 3);
    expect(api.readAppLogs).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBeNull();
  });
});
