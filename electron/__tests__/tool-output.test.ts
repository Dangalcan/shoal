import { describe, it, expect } from 'vitest';
import { readableLines } from '../utils/tool-output';

/** What kubectl 1.36 prints for `get pods` when it cannot reach the server. */
const refused = (reason: string, server: string): string =>
  [
    `E1220 16:26:24.694255   15812 memcache.go:265] "Unhandled Error" err="couldn't get current server API group list: Get \\"${server}/api?timeout=32s\\": ${reason}"`,
    `E1220 16:26:24.729824   15812 memcache.go:265] "Unhandled Error" err="couldn't get current server API group list: Get \\"${server}/api?timeout=32s\\": ${reason}"`,
    `Unable to connect to the server: ${reason}`,
    '',
  ].join('\n');

describe('readableLines', () => {
  it.each([
    [
      'dial tcp 127.0.0.1:1: connect: connection refused',
      'https://127.0.0.1:1',
    ],
    [
      'dial tcp: lookup nope.invalid: no such host',
      'https://nope.invalid:6443',
    ],
  ])('finds what kubectl says after its debugging: %s', (reason, server) => {
    expect(readableLines(refused(reason, server))).toEqual([
      `Unable to connect to the server: ${reason}`,
    ]);
  });

  it('keeps every line of a tool that does not debug', () => {
    expect(
      readableLines('error: context "x" does not exist\r\n\r\n  see: help\n')
    ).toEqual(['error: context "x" does not exist', 'see: help']);
  });

  it('leaves out the colour codes', () => {
    // k3d and kompose write them even when stderr is not a terminal.
    expect(
      readableLines(
        '\u001b[31mFATA\u001b[0m[0000] No nodes found for given cluster \n\u001b[0m\n'
      )
    ).toEqual(['FATA[0000] No nodes found for given cluster']);
  });

  it('shows the first debugging line, without its header, when there is nothing else', () => {
    expect(
      readableLines(
        'W1220 16:26:24.694255   15812 loader.go:222] Config not found: /x\n' +
          'E1220 16:26:24.694300   15812 memcache.go:265] "Unhandled Error"\n'
      )
    ).toEqual(['Config not found: /x']);
  });

  it('does not take a message that only resembles one for debugging', () => {
    const line = 'E1220 is not a valid quantity';
    expect(readableLines(line)).toEqual([line]);
  });

  it('has nothing to say about empty output', () => {
    expect(readableLines('')).toEqual([]);
    expect(readableLines(' \n \r\n')).toEqual([]);
  });
});
