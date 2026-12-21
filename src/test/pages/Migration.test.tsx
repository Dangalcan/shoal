import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Migration } from '../../pages/Migration';
import { render, screen, fireEvent, waitFor } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { Route, Routes, useLocation } from 'react-router-dom';
import type { ComposeConversion } from '../../types.d';

let mockApi: ReturnType<typeof createMockElectronAPI>;

function CurrentPath() {
  return <p data-testid="current-path">{useLocation().pathname}</p>;
}

const conversion: ComposeConversion = {
  source: 'compose',
  manifests: [
    {
      fileName: 'web-deployment.yaml',
      kind: 'Deployment',
      name: 'web',
      content: 'kind: Deployment',
    },
  ],
  warnings: ['Restart policy "unless-stopped" is not supported'],
  locallyBuiltImages: ['api'],
};

describe('Migration Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi = createMockElectronAPI({
      getCurrentContext: vi
        .fn()
        .mockResolvedValue({ success: true, data: 'kind-test' }),
      migrationConvert: vi
        .fn()
        .mockResolvedValue({ success: true, data: conversion }),
    });
  });

  it('renders the page header', async () => {
    render(<Migration />, { api: mockApi });

    await waitFor(() => {
      expect(
        screen.getByText('Migrate from Docker Compose')
      ).toBeInTheDocument();
    });
  });

  it('shows install instructions when kompose is missing', async () => {
    mockApi.getToolStatus = vi.fn().mockResolvedValue({
      success: true,
      data: { tool: 'kompose', installed: false },
    });

    render(<Migration />, { api: mockApi });

    await waitFor(() => {
      expect(screen.getByText('kompose not found')).toBeInTheDocument();
    });
    expect(mockApi.getToolStatus).toHaveBeenCalledWith('kompose');
    expect(screen.queryByText('Select compose file')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Install instructions'));
    expect(mockApi.openExternal).toHaveBeenCalledWith(
      'https://kompose.io/installation/'
    );
  });

  it('looks for kompose again on request', async () => {
    mockApi.getToolStatus = vi
      .fn()
      .mockResolvedValueOnce({
        success: true,
        data: { tool: 'kompose', installed: false },
      })
      .mockResolvedValue({
        success: true,
        data: { tool: 'kompose', installed: true, version: '1.38.0' },
      });
    render(<Migration />, { api: mockApi });

    fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));

    expect(await screen.findByText('Select compose file')).toBeInTheDocument();
    expect(screen.queryByText('kompose not found')).not.toBeInTheDocument();
  });

  it('shows the select step when kompose is available', async () => {
    render(<Migration />, { api: mockApi });

    await waitFor(() => {
      expect(screen.getByText('Select compose file')).toBeInTheDocument();
    });
  });

  it('shows manifests, warnings and local image hints after conversion', async () => {
    render(<Migration />, { api: mockApi });
    await waitFor(() => {
      expect(screen.getByText('Select compose file')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Select compose file'));

    await waitFor(() => {
      expect(screen.getByText('web-deployment.yaml')).toBeInTheDocument();
    });
    expect(mockApi.migrationSelectFiles).toHaveBeenCalledWith('compose');
    expect(
      screen.getByText('C:/project/docker-compose.yml')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Restart policy "unless-stopped" is not supported')
    ).toBeInTheDocument();
    expect(screen.getByText('Locally built images')).toBeInTheDocument();
    expect(screen.getByText('Import 1 manifests')).toBeInTheDocument();
  });

  it('imports the manifests and shows the done step', async () => {
    render(<Migration />, { api: mockApi });
    await waitFor(() => {
      expect(screen.getByText('Select compose file')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Select compose file'));
    await waitFor(() => {
      expect(screen.getByText('Import 1 manifests')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Import 1 manifests'));

    await waitFor(() => {
      expect(screen.getByText('Migration imported')).toBeInTheDocument();
    });
    expect(mockApi.migrationImportManifests).toHaveBeenCalledWith(
      expect.objectContaining({
        projectName: 'compose-migration',
        contextName: 'kind-test',
      })
    );
  });

  it('shows the conversion in progress on the select button', async () => {
    mockApi.migrationConvert = vi.fn(() => new Promise<never>(() => {}));
    render(<Migration />, { api: mockApi });

    fireEvent.click(await screen.findByText('Select compose file'));

    const converting = await screen.findByRole('button', {
      name: 'Converting...',
    });
    expect(converting).toBeDisabled();
    expect(mockApi.migrationConvert).toHaveBeenCalledWith('mock-compose-token');
  });

  it('opens the Manifests page from the done step', async () => {
    render(
      <Routes>
        <Route path="/migration" element={<Migration />} />
        <Route path="*" element={<CurrentPath />} />
      </Routes>,
      { api: mockApi, initialEntries: ['/migration'] }
    );
    fireEvent.click(await screen.findByText('Select compose file'));
    fireEvent.click(await screen.findByText('Import 1 manifests'));

    fireEvent.click(
      await screen.findByRole('button', { name: 'Open Manifests' })
    );

    expect(screen.getByTestId('current-path')).toHaveTextContent('/manifests');
  });
});
