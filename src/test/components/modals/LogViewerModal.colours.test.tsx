/**
 * Many programs write their log in colour, also when nobody watches a
 * terminal, and `kubectl logs` passes it on as it is.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.unmock('../../../components/modals/LogViewerModal');

import {
  act,
  createMockElectronAPI,
  fireEvent,
  render,
  screen,
  waitFor,
} from '../../utils';
import { LogViewerModal } from '../../../components/modals/LogViewerModal';

const LINE =
  '\u001b[32mINFO\u001b[0m[0001] listening on \u001b[1m:8080\u001b[0m';
const READ = 'INFO[0001] listening on :8080';

type LinesListener = (streamId: string, lines: string[]) => void;

const content = () => screen.getByTestId('log-content');

function openLogs() {
  const api = createMockElectronAPI();
  let send: LinesListener = () => {};
  api.getLogs.mockResolvedValue({ success: true, data: `${LINE}\nplain` });
  api.logStreamStart.mockResolvedValue({
    success: true,
    data: { streamId: 'stream-1' },
  });
  api.onLogStreamLines.mockImplementation((listener: LinesListener) => {
    send = listener;
    return () => {};
  });
  render(
    <LogViewerModal
      isOpen
      onClose={vi.fn()}
      clusterName="kind-dev"
      podName="web"
      namespace="default"
    />,
    { api }
  );
  return (lines: string[]) => act(() => send('stream-1', lines));
}

describe('the log of a program that writes in colour', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is read, filtered and copied without the codes', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    openLogs();
    await waitFor(() => expect(content().textContent).toBe(`${READ}\nplain`));

    fireEvent.change(screen.getByLabelText('Filter logs'), {
      target: { value: 'on :8080' },
    });
    expect(content().textContent).toBe(READ);

    fireEvent.click(screen.getByTitle('Copy logs'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(READ));
    vi.unstubAllGlobals();
  });

  it('is followed without them too', async () => {
    const send = openLogs();
    await screen.findByText(/plain/);
    fireEvent.click(screen.getByRole('button', { name: /follow/i }));
    await waitFor(() =>
      expect(screen.getByTestId('log-stream-status')).toHaveTextContent('Live')
    );

    send([LINE]);

    expect(content().textContent).toBe(READ);
  });
});
