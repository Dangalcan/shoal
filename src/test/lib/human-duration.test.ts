import { describe, it, expect } from 'vitest';
import { formatHumanDuration } from '../../lib/human-duration';

const S = 1000;
const M = 60 * S;
const H = 60 * M;
const D = 24 * H;

describe('formatHumanDuration', () => {
  it.each([
    [0, '0s'],
    [-500, '0s'],
    [-1000, '0s'],
    [-2000, '<invalid>'],
    [45 * S, '45s'],
    [119 * S, '119s'],
    [120 * S, '2m'],
    [5 * M + 30 * S, '5m30s'],
    [9 * M + 59 * S, '9m59s'],
    [10 * M, '10m'],
    [95 * M, '95m'],
    [179 * M, '179m'],
    [180 * M, '3h'],
    [5 * H + 12 * M, '5h12m'],
    [47 * H, '47h'],
    [48 * H, '2d'],
    [76 * H, '3d4h'],
    [30 * D, '30d'],
    [126 * D, '126d'],
    [730 * D, '2y'],
    [730 * D + 23 * H, '2y'],
    [731 * D, '2y1d'],
    [800 * D, '2y70d'],
    [NaN, '<invalid>'],
    [Infinity, '<invalid>'],
  ])('formats %d ms as %s', (ms, expected) => {
    expect(formatHumanDuration(ms)).toBe(expected);
  });
});
