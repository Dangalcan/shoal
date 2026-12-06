import { describe, it, expect } from 'vitest';
import {
  hpaFirstCurrentValue,
  hpaTargetsText,
} from '../../../lib/resources/hpa-targets';

describe('hpaTargetsText', () => {
  it('names a metric type it does not know, as kubectl does', () => {
    expect(hpaTargetsText([{ type: 'Bogus' }], [])).toBe('<unknown type>');
    expect(hpaTargetsText(['not an object'], [])).toBe('<unknown type>');
  });

  it('shows <none> without metrics', () => {
    expect(hpaTargetsText(undefined, undefined)).toBe('<none>');
    expect(hpaTargetsText([], [])).toBe('<none>');
  });
});

describe('hpaFirstCurrentValue', () => {
  it('has no value for an unknown or missing first metric', () => {
    expect(hpaFirstCurrentValue([{ type: 'Bogus' }], [])).toBeUndefined();
    expect(hpaFirstCurrentValue(undefined, undefined)).toBeUndefined();
  });

  it('reads the average of an External metric that targets an average', () => {
    expect(
      hpaFirstCurrentValue(
        [{ type: 'External', external: { target: { averageValue: '5' } } }],
        [{ type: 'External', external: { current: { averageValue: '3' } } }]
      )
    ).toBe('3');
  });

  it('reads the plain value of an Object or External metric that targets a value', () => {
    expect(
      hpaFirstCurrentValue(
        [{ type: 'Object', object: { target: { value: '5' } } }],
        [{ type: 'Object', object: { current: { value: '9' } } }]
      )
    ).toBe('9');
    expect(
      hpaFirstCurrentValue(
        [{ type: 'External', external: { target: { value: '5' } } }],
        []
      )
    ).toBeUndefined();
  });

  it('reads the average of a Pods metric', () => {
    expect(
      hpaFirstCurrentValue(
        [{ type: 'Pods', pods: { target: { averageValue: '1' } } }],
        [{ type: 'Pods', pods: { current: { averageValue: '2' } } }]
      )
    ).toBe('2');
  });
});
