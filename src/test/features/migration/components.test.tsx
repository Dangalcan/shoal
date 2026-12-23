import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { FailuresBox } from '../../../features/migration/components/FailuresBox';
import { MigrationToolNotice } from '../../../features/migration/components/MigrationToolNotice';
import {
  SelectStep,
  fileNameOf,
} from '../../../features/migration/components/SelectStep';
import { SourcePicker } from '../../../features/migration/components/SourcePicker';
import { WarningsPanel } from '../../../features/migration/components/WarningsPanel';
import {
  MIGRATION_SOURCES,
  MIGRATION_SOURCE_ORDER,
} from '../../../features/migration/sources';
import type { MigrationWarning } from '../../../types';

describe('migration sources', () => {
  it('offers every source, each with what the page needs', () => {
    expect([...MIGRATION_SOURCE_ORDER].sort()).toEqual(
      Object.keys(MIGRATION_SOURCES).sort()
    );
    for (const info of Object.values(MIGRATION_SOURCES)) {
      expect(info.installUrl).toMatch(/^https:\/\//);
      expect(info.defaultFolderName).toMatch(/^[a-z-]+$/);
    }
  });
});

describe('SourcePicker', () => {
  it('offers the sources as a radio group and reports a choice', () => {
    const onChange = vi.fn();
    render(<SourcePicker value="compose" onChange={onChange} />);

    const group = screen.getByRole('radiogroup', { name: 'Migrate from' });
    const compose = within(group).getByRole('radio', {
      name: 'Docker Compose',
    });
    const nomad = within(group).getByRole('radio', { name: 'Nomad' });
    expect(compose).toBeChecked();
    expect(nomad).not.toBeChecked();
    // Only what is new says so.
    expect(within(group).getAllByText('Beta')).toHaveLength(1);
    expect(nomad.closest('label')).toHaveTextContent('Beta');

    fireEvent.click(nomad);
    expect(onChange).toHaveBeenCalledWith('nomad');
  });

  it('marks the chosen source and can be switched off', () => {
    render(<SourcePicker value="nomad" onChange={vi.fn()} disabled />);

    const nomad = screen.getByRole('radio', { name: 'Nomad' });
    expect(nomad).toBeChecked();
    expect(nomad).toBeDisabled();
    expect(nomad.closest('label')).toHaveClass(
      'migration-page__source--selected'
    );
    expect(
      screen.getByRole('radio', { name: 'Docker Compose' }).closest('label')
    ).not.toHaveClass('migration-page__source--selected');
  });
});

describe('SelectStep', () => {
  it.each([
    ['compose', 'Select compose file', /docker-compose file/],
    ['nomad', 'Select job files', /Nomad jobs/],
  ] as const)('says what %s takes', (source, button, title) => {
    const onSelect = vi.fn();
    render(
      <SelectStep source={source} converting={false} onSelect={onSelect} />
    );

    expect(screen.getByText(title)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('shows a conversion in progress', () => {
    render(<SelectStep source="nomad" converting onSelect={vi.fn()} />);

    expect(
      screen.getByRole('button', { name: 'Converting...' })
    ).toBeDisabled();
  });

  describe('variable files', () => {
    const control = (filePaths: string[]) => ({
      filePaths,
      onAdd: vi.fn(),
      onClear: vi.fn(),
    });

    it('says nothing of them for a source that has none', () => {
      render(
        <SelectStep source="compose" converting={false} onSelect={vi.fn()} />
      );

      expect(
        screen.queryByRole('button', { name: 'Add variable files' })
      ).not.toBeInTheDocument();
    });

    it('offers to add them before the jobs are picked', () => {
      const variableFiles = control([]);
      render(
        <SelectStep
          source="nomad"
          converting={false}
          onSelect={vi.fn()}
          variableFiles={variableFiles}
        />
      );

      expect(screen.getByText(/-var-file/)).toBeInTheDocument();
      expect(screen.queryByRole('list')).not.toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: 'Add variable files' })
      );
      expect(variableFiles.onAdd).toHaveBeenCalledTimes(1);
    });

    it('lists the ones picked by name, in order, with the folder on hover', () => {
      const variableFiles = control([
        'C:\\jobs\\common.vars',
        '/home/me/jobs/prod.vars.json',
      ]);
      render(
        <SelectStep
          source="nomad"
          converting={false}
          onSelect={vi.fn()}
          variableFiles={variableFiles}
        />
      );

      const items = within(
        screen.getByRole('list', { name: 'Variable files' })
      ).getAllByRole('listitem');
      expect(items.map((item) => item.textContent)).toEqual([
        'common.vars',
        'prod.vars.json',
      ]);
      expect(items[0]).toHaveAttribute('title', 'C:\\jobs\\common.vars');
      expect(
        screen.getByText(/a later file wins over an earlier one/)
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Add more' }));
      fireEvent.click(screen.getByRole('button', { name: 'Remove all' }));
      expect(variableFiles.onAdd).toHaveBeenCalledTimes(1);
      expect(variableFiles.onClear).toHaveBeenCalledTimes(1);
    });

    it('does not speak of an order with a single file', () => {
      render(
        <SelectStep
          source="nomad"
          converting={false}
          onSelect={vi.fn()}
          variableFiles={control(['C:/jobs/prod.vars'])}
        />
      );

      expect(screen.queryByText(/a later file wins/)).not.toBeInTheDocument();
    });

    it.each([[[] as string[]], [['C:/jobs/prod.vars']]])(
      'holds its buttons while a conversion runs (%j)',
      (filePaths) => {
        render(
          <SelectStep
            source="nomad"
            converting
            onSelect={vi.fn()}
            variableFiles={control(filePaths)}
          />
        );

        for (const button of screen.getAllByRole('button')) {
          expect(button).toBeDisabled();
        }
      }
    );
  });
});

describe('fileNameOf', () => {
  it.each([
    ['C:\\jobs\\prod.vars', 'prod.vars'],
    ['/home/me/jobs/prod.vars', 'prod.vars'],
    ['prod.vars', 'prod.vars'],
    ['C:/jobs/', 'C:/jobs/'],
  ])('gives the last part of %s', (filePath, name) => {
    expect(fileNameOf(filePath)).toBe(name);
  });
});

describe('MigrationToolNotice', () => {
  it('stands in the way for a source that cannot do without its tool', () => {
    const onOpenInstallDocs = vi.fn();
    const onRecheck = vi.fn();
    render(
      <MigrationToolNotice
        source="compose"
        onOpenInstallDocs={onOpenInstallDocs}
        onRecheck={onRecheck}
      />
    );

    expect(screen.getByText('kompose not found')).toBeInTheDocument();
    expect(screen.getByRole('alert')).not.toHaveClass('tool-missing--compact');
    fireEvent.click(screen.getByRole('button', { name: 'kompose' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Install instructions' })
    );
    expect(onOpenInstallDocs).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(onRecheck).toHaveBeenCalledTimes(1);
  });

  it('is a banner for a source that only needs its tool for some files', () => {
    render(
      <MigrationToolNotice
        source="nomad"
        onOpenInstallDocs={vi.fn()}
        onRecheck={vi.fn()}
      />
    );

    expect(screen.getByText('nomad not found')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveClass('tool-missing--compact');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'jobs exported as JSON (nomad job inspect), which need nothing'
    );
  });
});

describe('WarningsPanel', () => {
  const warning = (
    category: MigrationWarning['category'],
    message: string
  ): MigrationWarning => ({
    code: `nomad.${message}`,
    category,
    message,
    origin: 'job web › group main',
  });

  it('shows nothing when there is nothing to say', () => {
    const { container } = render(
      <WarningsPanel warnings={[]} onOpenDocs={vi.fn()} />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('groups the warnings, security first, whatever order they come in', () => {
    render(
      <WarningsPanel
        warnings={[
          warning('approximated', 'cpu'),
          warning('not-converted', 'vault'),
          warning('security', 'auth'),
          warning('not-converted', 'consul'),
        ]}
        onOpenDocs={vi.fn()}
      />
    );

    expect(
      screen
        .getAllByRole('region')
        .map((region) => region.getAttribute('aria-label'))
    ).toEqual([
      'Security (1)',
      'Not converted (2)',
      'Converted with an assumption (1)',
    ]);
    const notConverted = screen.getByRole('region', {
      name: 'Not converted (2)',
    });
    expect(
      within(notConverted)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual([
      'vaultjob web › group main · nomad.vault',
      'consuljob web › group main · nomad.consul',
    ]);
  });

  it('leaves out a category without warnings and links to what they mean', () => {
    const onOpenDocs = vi.fn();
    render(
      <WarningsPanel
        warnings={[warning('security', 'auth')]}
        onOpenDocs={onOpenDocs}
      />
    );

    expect(screen.getAllByRole('region')).toHaveLength(1);
    fireEvent.click(
      screen.getByRole('button', { name: 'What every warning means' })
    );
    expect(onOpenDocs).toHaveBeenCalledTimes(1);
  });
});

describe('FailuresBox', () => {
  it('shows nothing when every file was converted', () => {
    const { container } = render(<FailuresBox failures={[]} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('names each file that was left out, and why', () => {
    render(
      <FailuresBox
        failures={[
          { fileName: 'a.json', error: 'The file is not valid JSON' },
          { fileName: 'a.json', error: 'it has no ID' },
        ]}
      />
    );

    const box = screen.getByRole('region', { name: 'Files left out (2)' });
    expect(box).toHaveTextContent('2 files were left out');
    expect(
      within(box)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['a.json: The file is not valid JSON', 'a.json: it has no ID']);
  });

  it('counts one file as one', () => {
    render(<FailuresBox failures={[{ fileName: 'a.json', error: 'no' }]} />);

    expect(screen.getByText('1 file was left out')).toBeInTheDocument();
  });
});
