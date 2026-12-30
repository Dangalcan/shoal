/**
 * The reason of a failed command. Every text here is what kubectl 1.36 printed
 * when a server refused a request, with the paths cut short.
 */
import { describe, it, expect, vi } from 'vitest';
import { failureIn } from '../utils/tool-output';
import { describeExecError } from '../utils/safe-exec';

vi.mock('electron', () => ({ app: undefined }));

const DEPRECATED =
  'Warning: policy/v1beta1 PodSecurityPolicy is deprecated in v1.21+, unavailable in v1.25+';
const NOT_APPLIED_BEFORE =
  'Warning: resource secrets/s is missing the kubectl.kubernetes.io/last-applied-configuration annotation which is required by kubectl apply. The missing annotation will be patched automatically.';
const FORBIDDEN =
  'Error from server (Forbidden): configmaps "a" is forbidden: User "dev" cannot delete it';

const refusedPatch = (file: string, reason: string) => [
  'Error from server (Forbidden): error when applying patch:',
  '{"data":{"password":"bmV3c2VjcmV0"},"type":"x"}',
  'to:',
  'Resource: "/v1, Resource=secrets", GroupVersionKind: "/v1, Kind=Secret"',
  'Name: "s", Namespace: "default"',
  `for: "${file}": error when patching "${file}": ${reason}`,
];

const printed = (...lines: string[]) => [...lines, ''].join('\n');

describe('failureIn', () => {
  it('finds the failure after the warnings of the server', () => {
    expect(failureIn(printed(DEPRECATED, FORBIDDEN))).toBe(FORBIDDEN);
  });

  it('keeps the warning when there is nothing else', () => {
    expect(failureIn(printed(DEPRECATED))).toBe(DEPRECATED);
  });

  it.each(['s.yaml', 'C:/Users/jane/AppData/Local/Temp/shoal-manifest-1.yaml'])(
    'says why a change was refused, and not what the change was: %s',
    (file) => {
      const reason = 'secrets "s" is forbidden: User "dev" cannot patch';
      const message = failureIn(
        printed(NOT_APPLIED_BEFORE, DEPRECATED, ...refusedPatch(file, reason))
      );
      expect(message).toBe(`Error from server (Forbidden): ${reason}`);
      // The patch of a Secret has what it keeps, and the message is logged.
      expect(message).not.toContain('bmV3c2VjcmV0');
    }
  );

  it('does not show the change when the reason is missing', () => {
    const [title, patch] = refusedPatch('s.yaml', '');
    expect(failureIn(printed(title, patch))).toBe(title);
  });

  it('names each object that the cluster refused', () => {
    expect(
      failureIn(
        printed(...refusedPatch('m.yaml', 'secrets "s" is locked'), FORBIDDEN)
      )
    ).toBe(
      `Error from server (Forbidden): secrets "s" is locked\n${FORBIDDEN}`
    );
  });

  it('counts the ones that do not fit', () => {
    const errors = ['a', 'b', 'c', 'd', 'e'].map(
      (name) => `Error from server (Forbidden): pods "${name}" is forbidden`
    );
    expect(failureIn(printed(...errors))).toBe(
      [...errors.slice(0, 3), 'and 2 more'].join('\n')
    );
  });

  it('says which fields of an object are wrong', () => {
    expect(
      failureIn(
        printed(
          DEPRECATED,
          'The ConfigMap "m" is invalid: ',
          '* data.a: Invalid value: "x": first',
          '* data.b: Invalid value: "y": second'
        )
      )
    ).toBe(
      [
        'The ConfigMap "m" is invalid:',
        '* data.a: Invalid value: "x": first',
        '* data.b: Invalid value: "y": second',
      ].join('\n')
    );
  });

  it('has nothing to say about empty output', () => {
    expect(failureIn(' \n')).toBeUndefined();
  });

  it('is what the user reads', () => {
    const error = Object.assign(new Error('Command failed: kubectl …'), {
      code: 1,
      stderr: printed(DEPRECATED, FORBIDDEN),
    });
    expect(describeExecError('kubectl', error).message).toBe(
      `kubectl: ${FORBIDDEN}`
    );
  });
});
