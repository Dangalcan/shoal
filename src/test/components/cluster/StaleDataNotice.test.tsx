import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  StaleDataNotice,
  formatReadAt,
} from '../../../components/cluster/StaleDataNotice';

/**
 * The notice above a table whose refresh keeps failing: without it a cluster
 * that went down kept showing its pods as "Running" with nothing to say so.
 */
describe('StaleDataNotice', () => {
  const readAt = new Date(2026, 11, 22, 18, 2, 11).getTime();

  it('says what could not be refreshed, since when the list is old, and why', () => {
    render(
      <StaleDataNotice
        what="pods"
        error="kubectl did not answer in time"
        updatedAt={readAt}
        retrying={false}
        onRetry={() => {}}
      />
    );

    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('Could not refresh pods');
    expect(notice).toHaveTextContent(
      `The list below was read at ${formatReadAt(readAt)} and may be out of date.`
    );
    // The whole message is in the title: the text is clamped to two lines.
    expect(screen.getByText('kubectl did not answer in time')).toHaveAttribute(
      'title',
      'kubectl did not answer in time'
    );
  });

  it('retries on demand, and says so while the retry runs', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <StaleDataNotice
        what="jobs"
        error="down"
        updatedAt={readAt}
        retrying={false}
        onRetry={onRetry}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <StaleDataNotice
        what="jobs"
        error="down"
        updatedAt={readAt}
        retrying
        onRetry={onRetry}
      />
    );
    expect(screen.getByRole('button', { name: 'Retrying…' })).toBeDisabled();
  });

  it('does without the time when none is known', () => {
    render(
      <StaleDataNotice
        what="pods"
        error="down"
        updatedAt={null}
        retrying={false}
        onRetry={() => {}}
      />
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      'The list below is the last one the cluster answered with.'
    );
  });

  describe('formatReadAt', () => {
    it('gives the clock time of a reading from today', () => {
      const now = new Date(2026, 11, 22, 23, 59).getTime();
      expect(formatReadAt(readAt, now)).toBe(
        new Date(readAt).toLocaleTimeString()
      );
    });

    it('adds the date once the reading is from another day', () => {
      const nextMorning = new Date(2026, 11, 23, 8, 0).getTime();
      expect(formatReadAt(readAt, nextMorning)).toBe(
        new Date(readAt).toLocaleString()
      );
    });

    it('compares with the present by default', () => {
      const justNow = Date.now();
      expect(formatReadAt(justNow)).toBe(
        new Date(justNow).toLocaleTimeString()
      );
    });
  });
});
