import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  VariableValuesBox,
  missingVariablesOf,
} from '../../../features/migration/components/VariableValuesBox';
import type { MigrationFileFailure } from '../../../types';

/**
 * The box of the review that asks for the values of variables: which it asks
 * for, what it hands over, and when it lets a conversion start.
 */

const failures: MigrationFileFailure[] = [
  {
    fileName: 'shop.nomad.hcl',
    error: 'The variables "image", "replicas" have no value.',
    missingVariables: ['replicas', 'image'],
  },
  { fileName: 'notes.json', error: 'it has no ID' },
  {
    fileName: 'api.nomad.hcl',
    error: 'The variable "image" has no value.',
    missingVariables: ['image'],
  },
];

describe('missingVariablesOf', () => {
  it('names each variable once, in order, whatever files lack it', () => {
    expect(missingVariablesOf(failures)).toEqual(['image', 'replicas']);
    expect(missingVariablesOf([failures[1]])).toEqual([]);
    expect(missingVariablesOf([])).toEqual([]);
  });
});

describe('VariableValuesBox', () => {
  const onChange = vi.fn();
  const onConvertAgain = vi.fn();

  function show(props: Partial<Parameters<typeof VariableValuesBox>[0]> = {}) {
    return render(
      <VariableValuesBox
        failures={failures}
        hasManifests={false}
        values={{}}
        onChange={onChange}
        onConvertAgain={onConvertAgain}
        converting={false}
        {...props}
      />
    );
  }

  const box = () =>
    screen.getByRole('region', { name: 'Values for variables' });
  const convertAgain = () =>
    screen.getByRole('button', { name: 'Convert again' });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is not there when no file lacks a value', () => {
    const { container } = show({ failures: [failures[1]] });

    expect(container).toBeEmptyDOMElement();
  });

  it('asks for each missing variable by its name, and says the values are not kept', () => {
    show({ values: { image: 'nginx:1.27' } });

    expect(screen.getByLabelText('image')).toHaveValue('nginx:1.27');
    expect(screen.getByLabelText('replicas')).toHaveValue('');
    expect(box()).toHaveTextContent(
      'Job files were left out because some of their variables have no value.'
    );
    expect(box()).toHaveTextContent('Shoal does not save them.');
    // Nothing of the sort while there is no other manifest to lose.
    expect(box()).not.toHaveTextContent('Converting again reads every file');
  });

  it('speaks of one file and one variable as one', () => {
    show({ failures: [failures[2]] });

    expect(box()).toHaveTextContent(
      'A job file was left out because one of its variables has no value.'
    );
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });

  it('warns that converting again starts the review of the other manifests over', () => {
    show({ hasManifests: true });

    expect(box()).toHaveTextContent(
      'Converting again reads every file anew: changes made to the manifests below are not kept.'
    );
  });

  it('hands over what is typed, by variable', () => {
    show();

    fireEvent.change(screen.getByLabelText('replicas'), {
      target: { value: '3' },
    });

    expect(onChange).toHaveBeenCalledWith('replicas', '3');
  });

  it('converts again from the button and with Enter, once something is typed', () => {
    const { rerender } = show({ values: { image: '   ' } });
    // Spaces are not a value.
    expect(convertAgain()).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText('image'), { key: 'Enter' });
    expect(onConvertAgain).not.toHaveBeenCalled();

    rerender(
      <VariableValuesBox
        failures={failures}
        hasManifests={false}
        values={{ image: 'nginx:1.27' }}
        onChange={onChange}
        onConvertAgain={onConvertAgain}
        converting={false}
      />
    );
    fireEvent.click(convertAgain());
    fireEvent.keyDown(screen.getByLabelText('replicas'), { key: 'a' });
    fireEvent.keyDown(screen.getByLabelText('replicas'), { key: 'Enter' });

    expect(onConvertAgain).toHaveBeenCalledTimes(2);
  });

  it('holds its fields and its button while a conversion runs', () => {
    show({ values: { image: 'nginx:1.27' }, converting: true });

    expect(convertAgain()).toBeDisabled();
    expect(screen.getByLabelText('image')).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText('image'), { key: 'Enter' });
    expect(onConvertAgain).not.toHaveBeenCalled();
  });
});
