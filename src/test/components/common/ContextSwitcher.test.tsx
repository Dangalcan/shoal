import { describe, it, expect, vi } from 'vitest';
import { renderInApp, screen, waitFor, fireEvent } from '../../utils';
import { createMockElectronAPI } from '../../utils/mocks';
import { ContextSwitcher } from '../../../components/common/ContextSwitcher';

describe('ContextSwitcher', () => {
  it('should render current context', async () => {
    const mockApi = createMockElectronAPI({
      getClusters: vi.fn().mockResolvedValue({
        success: true,
        data: ['cluster-1', 'cluster-2'],
      }),
      getCurrentContext: vi.fn().mockResolvedValue({
        success: true,
        data: 'cluster-1',
      }),
    });

    await renderInApp(<ContextSwitcher />, { api: mockApi });

    await waitFor(() => {
      expect(screen.getByText('cluster-1')).toBeInTheDocument();
    });
  });

  it('should list available contexts', async () => {
    const mockApi = createMockElectronAPI({
      getClusters: vi.fn().mockResolvedValue({
        success: true,
        data: ['cluster-1', 'cluster-2'],
      }),
      getCurrentContext: vi.fn().mockResolvedValue({
        success: true,
        data: 'cluster-1',
      }),
    });

    await renderInApp(<ContextSwitcher />, { api: mockApi });

    await waitFor(() => {
      expect(screen.getByText('cluster-1')).toBeInTheDocument();
    });

    // Open dropdown
    const trigger = screen.getByText('cluster-1').closest('button');
    fireEvent.click(trigger!);

    await waitFor(() => {
      expect(screen.getByText(/available contexts/i)).toBeInTheDocument();
      expect(screen.getByText('cluster-2')).toBeInTheDocument();
    });
  });

  it('should call switchContext when clicking a context', async () => {
    const switchContextMock = vi.fn().mockResolvedValue({ success: true });
    const mockApi = createMockElectronAPI({
      getClusters: vi.fn().mockResolvedValue({
        success: true,
        data: ['cluster-1', 'cluster-2'],
      }),
      getCurrentContext: vi.fn().mockResolvedValue({
        success: true,
        data: 'cluster-1',
      }),
      switchContext: switchContextMock,
    });

    await renderInApp(<ContextSwitcher />, { api: mockApi });

    await waitFor(() => {
      expect(screen.getByText('cluster-1')).toBeInTheDocument();
    });

    // Open dropdown
    const trigger = screen.getByText('cluster-1').closest('button');
    fireEvent.click(trigger!);

    // Click new context
    const newContext = screen.getByText('cluster-2');
    fireEvent.click(newContext);

    await waitFor(() => {
      expect(switchContextMock).toHaveBeenCalledWith('cluster-2');
    });
  });

  it('should close dropdown when clicking outside', async () => {
    const mockApi = createMockElectronAPI({
      getClusters: vi.fn().mockResolvedValue({
        success: true,
        data: ['cluster-1', 'cluster-2'],
      }),
      getCurrentContext: vi.fn().mockResolvedValue({
        success: true,
        data: 'cluster-1',
      }),
    });

    await renderInApp(<ContextSwitcher />, { api: mockApi });

    await waitFor(() => {
      expect(screen.getByText('cluster-1')).toBeInTheDocument();
    });

    // Open dropdown
    const trigger = screen.getByText('cluster-1').closest('button');
    fireEvent.click(trigger!);
    expect(screen.getByText(/available contexts/i)).toBeInTheDocument();

    // Click outside
    fireEvent.mouseDown(document.body);

    await waitFor(() => {
      expect(screen.queryByText(/available contexts/i)).not.toBeInTheDocument();
    });
  });

  it('stays open when pressing inside the dropdown', async () => {
    const mockApi = createMockElectronAPI({
      getClusters: vi.fn().mockResolvedValue({
        success: true,
        data: ['cluster-1', 'cluster-2'],
      }),
      getCurrentContext: vi.fn().mockResolvedValue({
        success: true,
        data: 'cluster-1',
      }),
    });

    await renderInApp(<ContextSwitcher />, { api: mockApi });
    const trigger = (await screen.findByText('cluster-1')).closest('button');
    fireEvent.click(trigger!);

    fireEvent.mouseDown(screen.getByText('cluster-2'));

    expect(screen.getByText(/available contexts/i)).toBeInTheDocument();
  });

  it('should NOT call switchContext when clicking the current context', async () => {
    const switchContextMock = vi.fn();
    const mockApi = createMockElectronAPI({
      getClusters: vi.fn().mockResolvedValue({
        success: true,
        data: ['cluster-1', 'cluster-2'],
      }),
      getCurrentContext: vi.fn().mockResolvedValue({
        success: true,
        data: 'cluster-1',
      }),
      switchContext: switchContextMock,
    });

    await renderInApp(<ContextSwitcher />, { api: mockApi });

    await waitFor(() => {
      expect(screen.getByText('cluster-1')).toBeInTheDocument();
    });

    // Open dropdown
    const trigger = screen.getByText('cluster-1').closest('button');
    fireEvent.click(trigger!);

    // Click current context
    const currentContextItem = screen.getAllByText('cluster-1')[1]; // First one is the trigger
    fireEvent.click(currentContextItem);

    expect(switchContextMock).not.toHaveBeenCalled();
    expect(screen.queryByText(/available contexts/i)).not.toBeInTheDocument();
  });

  it('should show empty message when no clusters are available', async () => {
    const mockApi = createMockElectronAPI({
      getClusters: vi.fn().mockResolvedValue({
        success: true,
        data: [],
      }),
      getCurrentContext: vi.fn().mockResolvedValue({
        success: true,
        data: null,
      }),
    });

    await renderInApp(<ContextSwitcher />, { api: mockApi });

    await waitFor(() => {
      expect(screen.getByText('No Context')).toBeInTheDocument();
    });

    // Open dropdown
    const trigger = screen.getByText('No Context').closest('button');
    fireEvent.click(trigger!);

    expect(screen.getByText(/no contexts available/i)).toBeInTheDocument();
  });
});
