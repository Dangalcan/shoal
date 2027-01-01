import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { JobVariableFilesBox } from '../../../features/migration/components/JobVariableFilesBox';
import type { MigrationFileFailure } from '../../../types';

const TITLE = 'Variable files of each job';

function renderBox(
  overrides: Partial<Parameters<typeof JobVariableFilesBox>[0]> = {}
) {
  const props = {
    filePaths: [
      'C:/jobs/web.nomad.hcl',
      'C:/jobs/old.JSON',
      'C:/jobs/api.nomad.hcl',
    ],
    failures: [],
    hasManifests: true,
    shared: { filePaths: [], onAdd: vi.fn(), onClear: vi.fn() },
    own: {},
    onAddOwn: vi.fn(),
    onClearOwn: vi.fn(),
    changed: false,
    converting: false,
    onConvertAgain: vi.fn(),
    ...overrides,
  };
  render(<JobVariableFilesBox {...props} />);
  return props;
}

const box = () => screen.getByText(TITLE).closest('details');
const button = (name: string) => screen.getByRole('button', { name });

describe('JobVariableFilesBox', () => {
  it('is not there when every job has its values already', () => {
    renderBox({ filePaths: ['C:/jobs/web.json'] });

    expect(screen.queryByText(TITLE)).toBeNull();
  });

  const leftOut = (why: Partial<MigrationFileFailure>) => ({
    failures: [{ fileName: 'web.nomad.hcl', error: 'no', ...why }],
  });

  it.each<[string, Parameters<typeof renderBox>[0], boolean]>([
    ['closed after a conversion that needed nothing', {}, false],
    ['closed for a file that is no job', leftOut({}), false],
    [
      'open when a job lacks values',
      leftOut({ missingVariables: ['image'] }),
      true,
    ],
    [
      'open when a job got the files of another one',
      leftOut({ undeclaredVariables: ['image'] }),
      true,
    ],
    ['open when a job has files of its own', { own: { 0: ['C:/a'] } }, true],
    ['open until a change is converted', { changed: true }, true],
  ])('is %s', (_what, overrides, open) => {
    renderBox(overrides);

    expect(box()).toHaveProperty('open', open);
  });

  it('lists the files of each job file in order, and not those exported as JSON', () => {
    renderBox({
      shared: {
        filePaths: ['C:/jobs/common.vars'],
        onAdd: vi.fn(),
        onClear: vi.fn(),
      },
      own: { 2: ['C:/jobs/b.vars', 'C:/jobs/a.vars'] },
    });

    const names = (list: string) =>
      within(screen.getByRole('list', { name: list }))
        .getAllByRole('listitem')
        .map((item) => item.textContent);
    expect(screen.getByText('Every job')).toBeTruthy();
    expect(names('Variable files of every job')).toEqual(['common.vars']);
    expect(names('Variable files of api.nomad.hcl')).toEqual([
      'b.vars',
      'a.vars',
    ]);
    expect(
      screen.queryByRole('list', { name: 'Variable files of web.nomad.hcl' })
    ).toBeNull();
    expect(screen.queryByText('old.JSON')).toBeNull();
  });

  it('changes the files of the job whose button is used', () => {
    const props = renderBox({
      shared: { filePaths: ['C:/c'], onAdd: vi.fn(), onClear: vi.fn() },
      own: { 2: ['C:/jobs/a.vars'] },
    });

    fireEvent.click(button('Add variable files to every job'));
    expect(props.shared.onAdd).toHaveBeenCalledTimes(1);
    fireEvent.click(button('Remove the variable files of every job'));
    expect(props.shared.onClear).toHaveBeenCalledTimes(1);

    fireEvent.click(button('Add variable files to web.nomad.hcl'));
    expect(props.onAddOwn).toHaveBeenCalledWith(0);
    fireEvent.click(button('Remove the variable files of api.nomad.hcl'));
    expect(props.onClearOwn).toHaveBeenCalledWith(2);
  });

  it('has nothing to convert before the files are changed', () => {
    renderBox({ own: { 0: ['C:/a'] } });

    expect(button('Convert with these files')).toBeDisabled();
  });

  it('converts again with a change', () => {
    const props = renderBox({ changed: true });

    fireEvent.click(button('Convert with these files'));

    expect(props.onConvertAgain).toHaveBeenCalledTimes(1);
  });

  it('holds its buttons while a conversion runs', () => {
    renderBox({ changed: true, converting: true });

    for (const held of screen.getAllByRole('button')) {
      expect(held).toBeDisabled();
    }
  });

  it.each([
    ['warns that changes to the manifests are lost', true],
    ['says nothing of manifests when there are none', false],
  ])('%s', (_what, hasManifests) => {
    renderBox({ hasManifests });

    expect(screen.queryAllByText(/are not kept/)).toHaveLength(
      hasManifests ? 1 : 0
    );
  });
});
