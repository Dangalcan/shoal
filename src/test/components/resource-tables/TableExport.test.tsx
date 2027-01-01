import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { TableExport } from '../../../components/resource-tables/TableExport';
import { ApiProvider } from '../../../services/api-context';
import { createMockElectronAPI } from '../../utils/mocks';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('the buttons of a table', () => {
  let api: ReturnType<typeof createMockElectronAPI>;
  const writeText = vi.fn();
  const press = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }));
  const open = (names: string[]) =>
    render(
      <ApiProvider api={api}>
        <TableExport
          name="pods-prod"
          getTable={() => ({
            columns: ['Name'],
            rows: names.map((name) => [name]),
          })}
        />
      </ApiProvider>
    );

  beforeEach(() => {
    vi.clearAllMocks();
    writeText.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    api = createMockElectronAPI();
  });

  it('copy all the rows and say how many', async () => {
    open(Array.from({ length: 1234 }, (_, i) => `web-${i}`));
    press('Copy');
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        '1,234 rows copied to the clipboard'
      )
    );
    expect(writeText.mock.calls[0]![0].split('\n')).toHaveLength(1235);
  });

  it('say one row, and that it could not be copied', async () => {
    open(['web']);
    press('Copy');
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        '1 row copied to the clipboard'
      )
    );
    writeText.mockRejectedValue(new Error('denied'));
    press('Copy');
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not copy the table')
    );
  });

  it('save the table and say where, and nothing when it is cancelled', async () => {
    open(['web']);
    const button = screen.getByRole('button', { name: 'Export CSV' });
    fireEvent.click(button);
    expect(button).toBeDisabled();
    await waitFor(() => expect(button).toBeEnabled());
    expect(api.exportTable).toHaveBeenCalledWith({
      name: 'pods-prod',
      csv: 'Name\r\nweb\r\n',
    });
    expect(toast.success).not.toHaveBeenCalled();

    api.exportTable.mockResolvedValueOnce({ success: true, data: '~/p.csv' });
    fireEvent.click(button);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Table exported', {
        description: '~/p.csv',
      })
    );
  });

  it('say why it could not be saved', async () => {
    open(['web']);
    api.exportTable.mockResolvedValueOnce({ success: false, error: 'in use' });
    press('Export CSV');
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Could not export the table',
        expect.objectContaining({ description: 'in use' })
      )
    );
  });
});
