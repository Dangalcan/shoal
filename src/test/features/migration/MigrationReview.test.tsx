import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MigrationReview } from '../../../features/migration/components/MigrationReview';
import type { ComposeConversion, NomadConversion } from '../../../types';

/**
 * The review step of the Compose migration: the folder name field, the
 * kompose warnings and local-image notices, and the two actions.
 */

const conversion: ComposeConversion = {
  source: 'compose',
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
  warnings: ['Volume mount on the host is not supported'],
  locallyBuiltImages: ['shop/web:dev'],
};

function renderReview(
  overrides: Partial<Parameters<typeof MigrationReview>[0]> = {}
) {
  const props = {
    filePaths: ['C:/project/docker-compose.yml'],
    conversion,
    currentContext: 'kind-dev',
    projectName: 'shop',
    defaultProjectName: 'compose-migration',
    importing: false,
    onProjectNameChange: vi.fn(),
    onUpdateManifest: vi.fn(),
    onRemoveManifest: vi.fn(),
    onImport: vi.fn(),
    onReset: vi.fn(),
    onOpenWarningDocs: vi.fn(),
    variableValues: {
      values: {},
      onChange: vi.fn(),
      onConvertAgain: vi.fn(),
      converting: false,
    },
    variableFiles: {
      shared: { filePaths: [], onAdd: vi.fn(), onClear: vi.fn() },
      own: {},
      onAddOwn: vi.fn(),
      onClearOwn: vi.fn(),
      changed: false,
    },
    onLoadImage: null,
    ...overrides,
  };
  render(<MigrationReview {...props} />);
  return props;
}

describe('MigrationReview', () => {
  it('shows the warnings, the local images and the manifests', () => {
    renderReview();

    expect(
      screen.getByText('Volume mount on the host is not supported')
    ).toBeInTheDocument();
    expect(screen.getByText('shop/web:dev')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /web-deployment\.yaml/ })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /web-service\.yaml/ })
    ).toBeInTheDocument();
  });

  it('names the converted files and the folder an empty field gives', () => {
    renderReview({
      filePaths: ['C:/project/a.yml', 'C:/project/b.yml'],
      projectName: '',
    });

    expect(
      screen.getByText('C:/project/a.yml, C:/project/b.yml')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Manifest folder name')).toHaveAttribute(
      'placeholder',
      'compose-migration'
    );
  });

  it('reports folder name edits and the two actions', () => {
    const props = renderReview();

    fireEvent.change(screen.getByLabelText('Manifest folder name'), {
      target: { value: 'shop-v2' },
    });
    expect(props.onProjectNameChange).toHaveBeenCalledWith('shop-v2');

    fireEvent.click(screen.getByRole('button', { name: /Import 2 manifests/ }));
    expect(props.onImport).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(props.onReset).toHaveBeenCalledTimes(1);
  });

  it('disables both actions while importing', () => {
    renderReview({ importing: true });

    expect(screen.getByRole('button', { name: 'Start over' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /Import 2 manifests/ })
    ).toBeDisabled();
  });

  it('leaves out the warning boxes when kompose reported nothing', () => {
    renderReview({
      conversion: { ...conversion, warnings: [], locallyBuiltImages: [] },
    });

    expect(screen.queryByText('kompose warnings')).not.toBeInTheDocument();
    expect(screen.queryByText('Locally built images')).not.toBeInTheDocument();
    expect(screen.getByText('web-deployment.yaml')).toBeInTheDocument();
  });

  describe('locally built images', () => {
    function listAfter(text: RegExp) {
      return screen.getByText(text).nextElementSibling;
    }

    it('tells the images ready to load from the ones that are not', () => {
      renderReview({
        conversion: {
          ...conversion,
          locallyBuiltImages: ['shop/web:dev', 'api', 'shop-worker:latest'],
        },
      });

      expect(listAfter(/^Ready to load/)).toHaveTextContent(/^shop\/web:dev$/);
      expect(
        [...(listAfter(/^Not ready to load/)?.children ?? [])].map(
          (item) => item.textContent
        )
      ).toEqual(['api', 'shop-worker:latest']);
    });

    it('leaves out the fix when every image is ready', () => {
      renderReview();

      expect(screen.getByText(/^Ready to load/)).toBeInTheDocument();
      expect(screen.queryByText(/^Not ready to load/)).not.toBeInTheDocument();
    });

    it('loads each image that is ready, into a cluster that can take it', () => {
      const onLoadImage = vi.fn();
      renderReview({
        onLoadImage,
        conversion: {
          ...conversion,
          locallyBuiltImages: ['shop/web:dev', 'api', 'shop-worker:dev'],
        },
      });

      fireEvent.click(
        screen.getByRole('button', { name: 'Load shop/web:dev' })
      );
      expect(onLoadImage).toHaveBeenCalledExactlyOnceWith('shop/web:dev');
      expect(
        screen.getByRole('button', { name: 'Load shop-worker:dev' })
      ).toBeInTheDocument();
      // It has no tag: its name has to change first.
      expect(screen.queryByRole('button', { name: 'Load api' })).toBeNull();
    });

    it('keeps the load commands when no image is ready', () => {
      renderReview({
        conversion: { ...conversion, locallyBuiltImages: ['api'] },
      });

      expect(screen.queryByText(/^Ready to load/)).not.toBeInTheDocument();
      expect(screen.getByText(/^Not ready to load/)).toBeInTheDocument();
      expect(
        screen.getByText('kind load docker-image <image> --name <cluster>')
      ).toBeInTheDocument();
      expect(
        screen.getByText('k3d image import <image> -c <cluster> --mode direct')
      ).toBeInTheDocument();
      expect(
        screen.getByText('minikube image load <image>')
      ).toBeInTheDocument();
    });
  });

  describe('of a Nomad conversion', () => {
    const nomad: NomadConversion = {
      source: 'nomad',
      manifests: conversion.manifests,
      warnings: [
        {
          code: 'nomad.cpu',
          category: 'approximated',
          message: '500 MHz of CPU became a request of 250m',
          origin: 'job web › group main › task app',
          manifest: 'web-deployment.yaml',
        },
        {
          code: 'nomad.registry-auth',
          category: 'security',
          message: 'The task had registry credentials',
          origin: 'job web › group main › task app',
          manifest: 'web-deployment.yaml',
        },
        {
          code: 'nomad.namespace',
          category: 'approximated',
          message: 'The job is in the namespace "shop"',
          origin: 'job web',
        },
      ],
      jobs: [
        { id: 'web', type: 'service', fileName: 'web.nomad.hcl' },
        { id: 'report', type: 'batch', fileName: 'report.json' },
      ],
      failures: [{ fileName: 'notes.json', error: 'it has no ID' }],
      variableFiles: [],
      typedVariables: [],
    };

    it('names the jobs, the files left out and the warnings by category', () => {
      const props = renderReview({ conversion: nomad });

      expect(
        screen.getByText(/Converted 2 jobs/).closest('p')
      ).toHaveTextContent(
        'Converted 2 jobs web, report into 2 Kubernetes resources.'
      );
      expect(screen.getByText('web')).toHaveAttribute('title', 'web.nomad.hcl');
      expect(
        screen.getByRole('region', { name: 'Files left out (1)' })
      ).toHaveTextContent('notes.json: it has no ID');
      expect(
        screen.getByRole('region', { name: 'Security (1)' })
      ).toHaveTextContent('The task had registry credentials');
      expect(
        screen.getByRole('region', { name: 'Converted with an assumption (2)' })
      ).toBeInTheDocument();
      // None of what belongs to a Compose conversion.
      expect(screen.queryByText('kompose warnings')).not.toBeInTheDocument();
      expect(
        screen.queryByText('Locally built images')
      ).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByRole('button', { name: 'What every warning means' })
      );
      expect(props.onOpenWarningDocs).toHaveBeenCalledTimes(1);
    });

    it('says how many warnings are about each manifest', () => {
      renderReview({ conversion: nomad });

      expect(
        screen.getByRole('button', { name: /web-deployment\.yaml/ })
      ).toHaveTextContent('2 warnings');
      expect(
        screen.getByRole('button', { name: /web-service\.yaml/ })
      ).not.toHaveTextContent('warning');
    });

    it('names a single job as one', () => {
      renderReview({
        conversion: {
          ...nomad,
          jobs: [nomad.jobs[0]],
          failures: [],
          warnings: [],
        },
      });

      expect(
        screen.getByText(/Converted the job/).closest('p')
      ).toHaveTextContent(
        /^Converted the job web into 2 Kubernetes resources\.$/
      );
      expect(screen.queryByRole('region')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'What every warning means' })
      ).not.toBeInTheDocument();
    });
  });

  it('names the variable files a Nomad conversion was read with, in order', () => {
    renderReview({
      conversion: {
        source: 'nomad',
        manifests: conversion.manifests,
        warnings: [],
        jobs: [{ id: 'web', type: 'service', fileName: 'web.nomad.hcl' }],
        failures: [],
        variableFiles: ['common.vars', 'prod.vars.json'],
        typedVariables: [],
      },
    });

    expect(
      screen.getByText(/Converted the job/).closest('p')
    ).toHaveTextContent(
      'Converted the job web into 2 Kubernetes resources, with the values of common.vars, prod.vars.json.'
    );
  });

  describe('of Nomad jobs whose variables lack values', () => {
    const shop = {
      fileName: 'shop.nomad.hcl',
      error: 'The variables "image", "replicas" have no value.',
      missingVariables: ['image', 'replicas'],
    };
    const lacking = (
      overrides: Partial<NomadConversion> = {}
    ): NomadConversion => ({
      source: 'nomad',
      manifests: [],
      warnings: [],
      jobs: [],
      failures: [shop],
      variableFiles: [],
      typedVariables: [],
      ...overrides,
    });

    it('asks for the values and offers nothing to import while no job is converted', () => {
      const props = renderReview({
        conversion: lacking(),
        variableValues: {
          values: { image: 'nginx:1.27' },
          onChange: vi.fn(),
          onConvertAgain: vi.fn(),
          converting: false,
        },
      });

      expect(screen.getByText('No job could be converted yet.')).toBeVisible();
      expect(
        screen.getByRole('region', { name: 'Files left out (1)' })
      ).toHaveTextContent('shop.nomad.hcl');
      expect(screen.getByLabelText('image')).toHaveValue('nginx:1.27');
      expect(screen.queryByLabelText('Manifest folder name')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Import/ })).toBeNull();

      fireEvent.change(screen.getByLabelText('replicas'), {
        target: { value: '3' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Convert again' }));
      fireEvent.click(screen.getByRole('button', { name: 'Start over' }));

      expect(props.variableValues.onChange).toHaveBeenCalledWith(
        'replicas',
        '3'
      );
      expect(props.variableValues.onConvertAgain).toHaveBeenCalledTimes(1);
      expect(props.onReset).toHaveBeenCalledTimes(1);
    });

    it('asks for them beside the jobs that were converted, which can be imported', () => {
      renderReview({
        conversion: lacking({
          manifests: conversion.manifests,
          jobs: [{ id: 'web', type: 'service', fileName: 'web.nomad.hcl' }],
        }),
      });

      expect(
        screen.getByRole('region', { name: 'Values for variables' })
      ).toHaveTextContent('changes made to the manifests below are not kept');
      expect(
        screen.getByRole('button', { name: 'Import 2 manifests' })
      ).toBeEnabled();
    });

    it('says which variables took a typed value, after the variable files', () => {
      const converted = {
        manifests: conversion.manifests,
        jobs: [{ id: 'shop', type: 'service', fileName: 'shop.nomad.hcl' }],
        failures: [],
      };

      renderReview({
        conversion: lacking({
          ...converted,
          typedVariables: ['image', 'replicas'],
        }),
      });
      expect(
        screen.getByText(/Converted the job/).closest('p')
      ).toHaveTextContent(
        'Converted the job shop into 2 Kubernetes resources, with the values typed for image, replicas.'
      );
      expect(
        screen.queryByRole('region', { name: 'Values for variables' })
      ).toBeNull();
    });

    it('names both the files and the typed values when a job took its values from both', () => {
      renderReview({
        conversion: lacking({
          manifests: conversion.manifests,
          jobs: [{ id: 'shop', type: 'service', fileName: 'shop.nomad.hcl' }],
          failures: [],
          variableFiles: ['common.vars'],
          typedVariables: ['db_password'],
        }),
      });

      expect(
        screen.getByText(/Converted the job/).closest('p')
      ).toHaveTextContent(
        'with the values of common.vars and the values typed for db_password.'
      );
    });
  });

  it('shows a placeholder context while it is still loading', () => {
    renderReview({ currentContext: null });

    expect(screen.getByText('...')).toBeInTheDocument();
    expect(screen.queryByText('kind-dev')).not.toBeInTheDocument();
  });
});
