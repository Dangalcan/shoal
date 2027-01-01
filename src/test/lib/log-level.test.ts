import { describe, it, expect } from 'vitest';
import { lineLevel, type LogLevel } from '../../lib/log-level';

const check = (level: LogLevel | null, lines: string[]) =>
  it.each(lines)('%s', (line) => expect(lineLevel(line)).toBe(level));

describe('a line that says it is an error', () => {
  check('error', [
    '{"level":"error","ts":1767175200,"msg":"cannot connect"}',
    '{"severity":"CRITICAL","message":"out of memory"}',
    '{"time":1767175200000,"pid":1,"hostname":"web","level":50,"msg":"boom"}',
    '{"message":"boom","level":400,"level_name":"ERROR","channel":"app"}',
    '{"EventId":0,"LogLevel":"Error","Category":"Shop"}',
    '{"@t":"2026-12-31T10:20:30Z","@l":"Fatal","@mt":"boom"}',
    '{"@timestamp":"2026-12-31T10:20:30Z","log.level":"error"}',
    '{"@timestamp":"2026-12-31T10:20:30Z","log":{"level":"error"}}',
    '{"t":{"$date":"2026-12-31"},"s":"E","c":"NETWORK","msg":"closed"}',
    'time="2026-12-31T10:20:30Z" level=error msg="no \\"such\\" host"',
    'time=2026-12-31T10:20:30.000Z level=ERROR msg=boom',
    't=2026-12-31T10:20:30+0000 lvl=eror msg="boom" logger=grafana',
    'ts=2026-12-31T10:20:30Z caller=main.go:12 level="error" err=boom',
    'E1231 10:20:30.123456       1 reflector.go:150] Failed to watch',
    'F1231 10:20:30.123456       1 main.go:15] cannot start',
    '[E 2026-12-31 10:20:30.123 ServerApp] boom',
    'E, [2026-12-31T10:20:30.123456 #1] ERROR -- : boom',
    '[ERROR] plugin/errors: 2 example.com. A: read udp: i/o timeout',
    '2026/12/31 10:20:30 [error] 31#31: *1 open() failed',
    '2026/12/31 10:20:30 [emerg] 1#1: host not found in upstream',
    '[Thu Dec 31 10:20:30.123456 2026] [core:error] [pid 7] AH00124',
    '[2026-12-31 10:20:30.123][1][critical][main] exiting',
    '[2026-12-31 10:20:30 +0000] [7] [ERROR] Exception in worker process',
    '[2026-12-31 10:20:30,123: ERROR/MainProcess] Task failed',
    '[2026-12-31T10:20:30Z ERROR shop::db] connection refused',
    '[2026-12-31T10:20:30,123][ERROR][o.e.b.Bootstrap] [node-1] Exception',
    '[2026-12-31T10:20:30.000+0000] {taskinstance.py:1824} ERROR - failed',
    '[2026-12-31 10:20:30] production.ERROR: Undefined index {"id":1}',
    '2026-12-31 10:20:30,123 - shop.orders - ERROR - no stock',
    '2026-12-31 10:20:30.123 | ERROR    | shop:sell:12 - no stock',
    '2026-12-31T10:20:30.123Z  ERROR 1 --- [shop] [main] c.e.Shop : boom',
    '10:20:30.123 [main] ERROR com.example.Shop - boom',
    '31-Dec-2026 10:20:30.123 SEVERE [main] org.apache.catalina boom',
    '[Nest] 1  - 12/31/2026, 10:20:30 AM   ERROR [ExceptionsHandler] boom',
    '2026-12-31T10:20:30.123Z\tERROR\tsetup\tunable to start manager',
    '2026-12-31T10:20:30.123456Z\terror\tcitadel\tcannot sign',
    '2026-12-31T10:20:30Z ERR cannot start error="boom"',
    '10:20AM FTL cannot start',
    '2026-12-31 10:20:30.123 UTC [57] ERROR:  relation "x" does not exist',
    '2026-12-31 10:20:30.123 CET [57] FATAL:  role "x" does not exist',
    '2026-12-31 10:20:30 error: no stock',
    '1767175200.123 ERROR boom',
    'ERROR:root:boom',
    'ERROR [main] 2026-12-31 10:20:30,123 CassandraDaemon.java:1 - boom',
    'fail: Microsoft.AspNetCore.Server.Kestrel[13]',
    'panic: runtime error: index out of range [5] with length 3',
    'Error: Cannot find module "express"',
    'error: unknown flag',
  ]);
});

describe('a line that says it is a warning', () => {
  check('warn', [
    '{"level":"warning","msg":"slow"}',
    '{"level":40,"time":1767175200000,"msg":"slow"}',
    'level=warn ts=2026-12-31T10:20:30Z msg="slow"',
    'W1231 10:20:30.123456       1 warnings.go:70] v1 Endpoints is deprecated',
    '2026-12-31T10:20:30.123456Z 0 [Warning] [MY-010068] [Server] CA',
    '2026-12-31 10:20:30 +0000 [warn]: #0 no patterns matched',
    '2026-12-31T10:20:30Z WRN slow',
    'warn: Shop.Orders[0]',
    'WARNING: overcommit_memory is set to 0',
  ]);
});

describe('a line that says it is information', () => {
  check('info', [
    '{"level":"info","msg":"no error found"}',
    '{"level":30,"time":1767175200000,"msg":"ready"}',
    'time="2026-12-31T10:20:30Z" level=info msg="level=error is not set"',
    'I1231 10:20:30.123456       1 main.go:15] no error',
    'I, [2026-12-31T10:20:30.123456 #1]  INFO -- : ready',
    '[2026/12/31 10:20:30] [ info] [engine] started (pid=1)',
    '2026-12-31 10:20:30.123 [notice] <0.44.0> Server startup complete',
    '2026-12-31 10:20:30.123 UTC [1] LOG:  database system is ready',
    '[Nest] 1  - 12/31/2026, 10:20:30 AM     LOG [NestFactory] Starting',
    '10:20:30,123 INFO  [org.jboss.as] (Controller Boot Thread) started',
    'INFO:     10.0.0.1:41234 - "GET /error HTTP/1.1" 500',
    'info: Microsoft.Hosting.Lifetime[14]',
  ]);
});

describe('a line that says it is for debugging', () => {
  check('debug', [
    '{"level":"trace","msg":"error"}',
    'level=debug msg="retry after an error"',
    'D, [2026-12-31T10:20:30.123456 #1] DEBUG -- : SELECT 1',
    '2026-12-31T10:20:30Z DBG error=nil',
    '31-Dec-2026 10:20:30.123 FINE [main] org.apache.catalina x',
    'dbug: Shop.Orders[0]',
  ]);
});

describe('a line that does not say its level', () => {
  check(null, [
    '',
    ' ',
    'e2e-tick 12',
    'Found 3 ERROR lines in the file',
    '3 ERROR lines were found',
    'An error happened, see [ERROR] above',
    'The error was fixed',
    'error handling is on',
    'Error handling is on',
    'errors: 0',
    'ERRORS: 0',
    'NOTE that this is slow',
    'use level=error to see fewer lines',
    '10.0.0.1 - - [31/Dec/2026:10:20:30 +0000] "GET /error HTTP/1.1" 500 12',
    '2026/12/31 10:20:30 http: TLS handshake error from 10.0.0.1:1234: EOF',
    '2026/12/31 10:20:30 Error listening on :80',
    '    at Error (/app/index.js:12:3)',
    'Caused by: java.lang.IllegalStateException: ERROR',
    '{"msg":"level: error"}',
    '{"level":3,"msg":"what 3 means is not known"}',
    '{"level":null,"log":null}',
    '{"error":{"level":"error"}}',
    '{ not json, level=error',
    '[main] starting',
    '-----',
    'a=1 b="not closed level=error',
  ]);
});

describe('a line that is very long', () => {
  it.each([
    ['quotes', '"\\"'.repeat(400_000)],
    ['one word', 'a'.repeat(1_000_000)],
    ['brackets', '['.repeat(1_000_000)],
    ['spaces', ' '.repeat(1_000_000)],
    ['pairs', 'a=1 '.repeat(250_000)],
    ['digits', '1'.repeat(1_000_000)],
    ['JSON', `{"level":"error","msg":"${'a'.repeat(1_000_000)}"}`],
  ])('is not read whole: %s', (_what, line) => {
    const before = performance.now();
    expect(lineLevel(line)).toBeNull();
    expect(performance.now() - before).toBeLessThan(1_000);
  });

  it('is read when its level is at the start', () => {
    const rest = 'x'.repeat(1_000_000);
    expect(lineLevel(`2026-12-31 10:20:30 ERROR ${rest}`)).toBe('error');
  });
});
