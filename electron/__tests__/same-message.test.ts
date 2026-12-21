import { describe, it, expect } from 'vitest';
import { messageKey } from '../shared/same-message';

describe('messageKey', () => {
  it.each([
    [
      'the time of an expired certificate check',
      'x509: certificate has expired: current time 2026-12-20T16:26:24+01:00 is after 2026-01-01T00:00:00Z',
      'x509: certificate has expired: current time 2026-12-20T16:26:34+01:00 is after 2026-01-01T00:00:00Z',
    ],
    [
      'the local port of a broken connection',
      'read tcp 10.0.0.5:52344->10.0.0.1:6443: i/o timeout',
      'read tcp 10.0.0.5:52391->10.0.0.1:6443: i/o timeout',
    ],
    [
      'the local port of a broken IPv6 connection',
      'read tcp [::1]:52344->[::1]:6443: i/o timeout',
      'read tcp [::1]:52391->[::1]:6443: i/o timeout',
    ],
    [
      'the time and process of a debugging line, anywhere in the text',
      'Watch error: E1220 16:26:24.694255   15812 memcache.go:265] "Unhandled"',
      'Watch error: E1220 16:26:34.112233    9001 memcache.go:265] "Unhandled"',
    ],
    [
      'the time that the IPC wrapper puts in front',
      '[2026-12-20T13:18:11.640Z] [IPC] [get-pods] ERROR: no',
      '[2026-12-20T13:18:21.012Z] [IPC] [get-pods] ERROR: no',
    ],
  ])('ignores %s', (_what, one, another) => {
    expect(one).not.toBe(another);
    expect(messageKey(one)).toBe(messageKey(another));
  });

  it.each([
    ['pods', 'pods "web-1" not found', 'pods "web-2" not found'],
    ['contexts', 'context "kind-a" missing', 'context "kind-b" missing'],
    ['servers', 'dial tcp 10.0.0.1:6443: no', 'dial tcp 10.0.0.2:6443: no'],
    [
      'server ports',
      'dial tcp 10.0.0.1:6443: no',
      'dial tcp 10.0.0.1:8443: no',
    ],
    [
      'remote ends of a connection',
      'read tcp 10.0.0.5:52344->10.0.0.1:6443: no',
      'read tcp 10.0.0.5:52344->10.0.0.1:8443: no',
    ],
    [
      'debugging lines',
      'E1220 16:26:24.694255   15812 memcache.go:265] a',
      'E1220 16:26:24.694255   15812 memcache.go:265] b',
    ],
    [
      'dates that are names',
      'backup-2026-12-20 failed',
      'backup-2026-12-21 failed',
    ],
  ])('tells different %s apart', (_what, one, another) => {
    expect(messageKey(one)).not.toBe(messageKey(another));
  });
});
