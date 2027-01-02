import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Migration } from '../../pages/Migration';
import { renderInApp, screen, fireEvent, waitFor } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { Route, Routes, useLocation } from 'react-router-dom';
import { NOMAD_WARNINGS_URL } from '../../features/migration/sources';
import type {
  ComposeConversion,
  LocalClusterStatus,
  NomadConversion,
} from '../../types.d';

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
    await renderInApp(<Migration />, { api: mockApi });

    await waitFor(() => {
      expect(screen.getByText('Migrate to Kubernetes')).toBeInTheDocument();
    });
  });

  it('shows install instructions when kompose is missing', async () => {
    mockApi.getToolStatus = vi.fn().mockResolvedValue({
      success: true,
      data: { tool: 'kompose', installed: false },
    });

    await renderInApp(<Migration />, { api: mockApi });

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

  it('offers Docker Compose first, and Nomad beside it', async () => {
    await renderInApp(<Migration />, { api: mockApi });

    expect(
      await screen.findByRole('radio', { name: 'Docker Compose' })
    ).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Nomad Beta' })).not.toBeChecked();
    expect(mockApi.getToolStatus).toHaveBeenCalledWith('kompose');
    expect(mockApi.getToolStatus).not.toHaveBeenCalledWith('nomad');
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
    await renderInApp(<Migration />, { api: mockApi });

    fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));

    expect(await screen.findByText('Select compose file')).toBeInTheDocument();
    expect(screen.queryByText('kompose not found')).not.toBeInTheDocument();
  });

  it('shows the select step when kompose is available', async () => {
    await renderInApp(<Migration />, { api: mockApi });

    await waitFor(() => {
      expect(screen.getByText('Select compose file')).toBeInTheDocument();
    });
  });

  it('shows manifests, warnings and local image hints after conversion', async () => {
    await renderInApp(<Migration />, { api: mockApi });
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
    await renderInApp(<Migration />, { api: mockApi });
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
    await renderInApp(<Migration />, { api: mockApi });

    fireEvent.click(await screen.findByText('Select compose file'));

    const converting = await screen.findByRole('button', {
      name: 'Converting...',
    });
    expect(converting).toBeDisabled();
    expect(mockApi.migrationConvert).toHaveBeenCalledWith(
      'mock-compose-token',
      undefined
    );
  });

  describe('from Nomad', () => {
    const nomad: NomadConversion = {
      source: 'nomad',
      manifests: [
        {
          fileName: 'web-deployment.yaml',
          kind: 'Deployment',
          name: 'web',
          content: 'kind: Deployment',
        },
        {
          fileName: 'web-service.yaml',
          kind: 'Service',
          name: 'web',
          content: 'kind: Service',
        },
      ],
      warnings: [
        {
          code: 'nomad.registry-auth',
          category: 'security',
          message: 'The task had registry credentials (auth).',
          origin: 'job web › group main › task app',
          manifest: 'web-deployment.yaml',
        },
      ],
      jobs: [{ id: 'web', type: 'service', fileName: 'web.nomad.hcl' }],
      failures: [{ fileName: 'notes.json', error: 'it has no ID' }],
      variableFiles: [],
      typedVariables: [],
    };

    /** Every tool is there but the ones named. */
    const without = (...missing: string[]) =>
      vi.fn().mockImplementation(async (tool: string) => ({
        success: true,
        data: { tool, installed: !missing.includes(tool) },
      }));

    beforeEach(() => {
      mockApi.migrationSelectFiles = vi.fn().mockResolvedValue({
        success: true,
        data: {
          token: 'mock-nomad-token',
          source: 'nomad',
          filePaths: ['C:/jobs/web.nomad.hcl', 'C:/jobs/notes.json'],
        },
      });
      mockApi.migrationConvert = vi
        .fn()
        .mockResolvedValue({ success: true, data: nomad });
    });

    const chooseNomad = async () => {
      fireEvent.click(await screen.findByRole('radio', { name: 'Nomad Beta' }));
      return await screen.findByRole('button', { name: 'Select job files' });
    };

    it('converts the picked job files and shows what the converter says', async () => {
      await renderInApp(<Migration />, { api: mockApi });

      fireEvent.click(await chooseNomad());

      expect(
        await screen.findByText('web-deployment.yaml')
      ).toBeInTheDocument();
      expect(mockApi.migrationSelectFiles).toHaveBeenCalledWith('nomad');
      expect(mockApi.migrationConvert).toHaveBeenCalledWith(
        'mock-nomad-token',
        undefined
      );
      expect(
        screen.getByRole('region', { name: 'Security (1)' })
      ).toBeInTheDocument();
      expect(
        screen.getByRole('region', { name: 'Files left out (1)' })
      ).toHaveTextContent('notes.json');
      // The picker is for before the conversion.
      expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByRole('button', { name: 'What every warning means' })
      );
      expect(mockApi.openExternal).toHaveBeenCalledWith(NOMAD_WARNINGS_URL);
    });

    it('takes variable files before the jobs, and converts with them', async () => {
      mockApi.migrationConvert = vi.fn().mockResolvedValue({
        success: true,
        data: { ...nomad, variableFiles: ['prod.vars.hcl'] },
      });
      await renderInApp(<Migration />, { api: mockApi });
      const selectJobs = await chooseNomad();

      fireEvent.click(
        screen.getByRole('button', { name: 'Add variable files' })
      );
      expect(
        await screen.findByRole('list', { name: 'Variable files' })
      ).toHaveTextContent('prod.vars.hcl');
      expect(mockApi.migrationSelectVariableFiles).toHaveBeenCalledWith(
        'nomad',
        undefined
      );

      fireEvent.click(selectJobs);

      expect(
        await screen.findByText('web-deployment.yaml')
      ).toBeInTheDocument();
      expect(mockApi.migrationConvert).toHaveBeenCalledWith(
        'mock-nomad-token',
        'mock-variables-token'
      );
      expect(
        screen.getByText(/Converted the job/).closest('p')
      ).toHaveTextContent('with the values of prod.vars.hcl.');
    });

    it('asks for the values a job lacks, and converts the same files again with them', async () => {
      const shop = {
        fileName: 'shop.nomad.hcl',
        error: 'The variables "image", "replicas" have no value.',
        missingVariables: ['image', 'replicas'],
      };
      mockApi.migrationConvert = vi
        .fn()
        .mockResolvedValueOnce({
          success: true,
          data: {
            ...nomad,
            manifests: [],
            jobs: [],
            warnings: [],
            failures: [shop],
          },
        })
        .mockResolvedValueOnce({
          success: true,
          data: {
            ...nomad,
            failures: [],
            typedVariables: ['image', 'replicas'],
          },
        });
      await renderInApp(<Migration />, { api: mockApi });

      fireEvent.click(await chooseNomad());

      // No job yet: the review asks, and offers nothing to import.
      expect(
        await screen.findByText('No job could be converted yet.')
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Import/ })).toBeNull();
      fireEvent.change(screen.getByLabelText('image'), {
        target: { value: ' nginx:1.27 ' },
      });
      fireEvent.change(screen.getByLabelText('replicas'), {
        target: { value: '3' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Convert again' }));

      expect(
        await screen.findByText('web-deployment.yaml')
      ).toBeInTheDocument();
      // The same pick, by its token, with what was typed and nothing else.
      expect(mockApi.migrationSelectFiles).toHaveBeenCalledTimes(1);
      expect(vi.mocked(mockApi.migrationConvert).mock.calls).toEqual([
        ['mock-nomad-token', undefined],
        [
          'mock-nomad-token',
          undefined,
          [
            { name: 'image', value: 'nginx:1.27' },
            { name: 'replicas', value: '3' },
          ],
        ],
      ]);
      expect(
        screen.getByText(/Converted the job/).closest('p')
      ).toHaveTextContent('with the values typed for image, replicas.');
      expect(
        screen.queryByRole('region', { name: 'Values for variables' })
      ).toBeNull();
    });

    it('converts again with the variable files given to one job', async () => {
      await renderInApp(<Migration />, { api: mockApi });
      fireEvent.click(await chooseNomad());

      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Add variable files to web.nomad.hcl',
          hidden: true,
        })
      );
      expect(
        await screen.findByRole('list', {
          name: 'Variable files of web.nomad.hcl',
        })
      ).toHaveTextContent('prod.vars.hcl');
      fireEvent.click(
        screen.getByRole('button', { name: 'Convert with these files' })
      );

      await waitFor(() =>
        expect(mockApi.migrationConvert).toHaveBeenLastCalledWith(
          'mock-nomad-token',
          undefined,
          [],
          [{ file: 0, token: 'mock-variables-token' }]
        )
      );
    });

    it('has no variable files for Docker Compose', async () => {
      await renderInApp(<Migration />, { api: mockApi });

      expect(
        await screen.findByRole('button', { name: 'Select compose file' })
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Add variable files' })
      ).not.toBeInTheDocument();
    });

    it('imports into a folder named after the source', async () => {
      await renderInApp(<Migration />, { api: mockApi });
      fireEvent.click(await chooseNomad());

      fireEvent.click(await screen.findByText('Import 2 manifests'));

      expect(await screen.findByText('Migration imported')).toBeInTheDocument();
      expect(mockApi.migrationImportManifests).toHaveBeenCalledWith(
        expect.objectContaining({ projectName: 'nomad-migration' })
      );

      // Back to the start, still on Nomad.
      fireEvent.click(
        screen.getByRole('button', { name: 'Migrate another project' })
      );
      expect(
        await screen.findByRole('radio', { name: 'Nomad Beta' })
      ).toBeChecked();
    });

    it('works without the nomad CLI, and says what the CLI is for', async () => {
      mockApi.getToolStatus = without('nomad');
      await renderInApp(<Migration />, { api: mockApi });

      const select = await chooseNomad();

      expect(await screen.findByText('nomad not found')).toBeInTheDocument();
      expect(select).toBeEnabled();
      expect(mockApi.getToolStatus).toHaveBeenCalledWith('nomad');
      fireEvent.click(screen.getByText('Install instructions'));
      expect(mockApi.openExternal).toHaveBeenCalledWith(
        'https://developer.hashicorp.com/nomad/install'
      );
    });

    it('says nothing about a nomad CLI that is there', async () => {
      await renderInApp(<Migration />, { api: mockApi });

      await chooseNomad();

      await waitFor(() =>
        expect(mockApi.getToolStatus).toHaveBeenCalledWith('nomad')
      );
      expect(screen.queryByText('nomad not found')).not.toBeInTheDocument();
      expect(screen.queryByText(/Checking for/)).not.toBeInTheDocument();
    });

    it('does not need kompose', async () => {
      mockApi.getToolStatus = without('kompose');
      await renderInApp(<Migration />, { api: mockApi });
      expect(await screen.findByText('kompose not found')).toBeInTheDocument();
      expect(screen.queryByText('Select compose file')).not.toBeInTheDocument();

      await chooseNomad();

      expect(screen.queryByText('kompose not found')).not.toBeInTheDocument();
    });

    it('keeps the source while a conversion runs', async () => {
      mockApi.migrationConvert = vi.fn(() => new Promise<never>(() => {}));
      await renderInApp(<Migration />, { api: mockApi });

      fireEvent.click(await chooseNomad());

      await screen.findByRole('button', { name: 'Converting...' });
      expect(
        screen.getByRole('radio', { name: 'Docker Compose' })
      ).toBeDisabled();
      expect(screen.getByRole('radio', { name: 'Nomad Beta' })).toBeDisabled();
    });
  });

  it('opens the Manifests page from the done step', async () => {
    await renderInApp(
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

  describe('loading the images it needs', () => {
    /** Converts a file whose images are ready, with `states` as Docker says. */
    const convert = async (states: Record<string, LocalClusterStatus>) => {
      mockApi.getClusters = vi
        .fn()
        .mockResolvedValue({ success: true, data: ['kind-test'] });
      mockApi.getClusterStates = vi
        .fn()
        .mockResolvedValue({ success: true, data: states });
      mockApi.getLocalImages = vi.fn().mockResolvedValue({
        success: true,
        data: [{ name: 'api:dev', size: '80MB', created: '1 hour ago' }],
      });
      mockApi.migrationConvert = vi.fn().mockResolvedValue({
        success: true,
        data: { ...conversion, locallyBuiltImages: ['api:dev'] },
      });
      await renderInApp(<Migration />, { api: mockApi });
      fireEvent.click(await screen.findByText('Select compose file'));
      await screen.findByText('Locally built images');
    };

    it('opens the dialog with the image chosen', async () => {
      await convert({
        'kind-test': { state: 'running', canStopAndStart: true },
      });
      fireEvent.click(
        await screen.findByRole('button', { name: 'Load api:dev' })
      );
      expect(screen.getByRole('dialog')).toHaveTextContent('kind-test');
      expect(
        await screen.findByRole('radio', { name: /api:dev/ })
      ).toBeChecked();
    });

    it('leaves the commands when the cluster cannot take them', async () => {
      await convert({
        'kind-test': { state: 'stopped', canStopAndStart: true },
      });
      expect(screen.getByText('Ready to load:')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Load / })).toBeNull();
    });
  });
});
