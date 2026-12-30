import net from 'net';
import os from 'os';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { assertPortsFree } from '../services/cluster/free-ports';
import log from '../logger';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

/** With real ports: what counts is what the system does with them. */
describe('assertPortsFree', () => {
  const servers: net.Server[] = [];

  /** Takes a port, any one that is free unless told which. */
  async function take(address: string, port = 0): Promise<number> {
    const server = net.createServer();
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, address, resolve);
    });
    return (server.address() as net.AddressInfo).port;
  }

  const check = (hostPorts: number[], open = false) =>
    assertPortsFree(
      hostPorts.map((hostPort) => ({
        hostPort,
        address: open ? '0.0.0.0' : '127.0.0.1',
      }))
    );

  /** The error of a system that does not let a port be used. */
  function refuseWith(code: string) {
    vi.spyOn(net.Server.prototype, 'listen').mockImplementation(function (
      this: net.Server
    ) {
      queueMicrotask(() =>
        this.emit('error', Object.assign(new Error(code), { code }))
      );
      return this;
    });
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await Promise.all(
      servers
        .splice(0)
        .map((server) => new Promise((resolve) => server.close(resolve)))
    );
  });

  it('is fine with no ports, and with free ones, which stay free', async () => {
    await expect(check([])).resolves.toBeUndefined();
    const port = await take('127.0.0.1');
    await new Promise((resolve) => servers.pop()!.close(resolve));
    await expect(check([port])).resolves.toBeUndefined();
    await expect(check([port], true)).resolves.toBeUndefined();
    await expect(take('127.0.0.1', port)).resolves.toBe(port);
  });

  // On Windows and macOS the second one could listen there too.
  it.each([
    ['127.0.0.1', false],
    ['127.0.0.1', true],
    ['0.0.0.0', false],
    ['0.0.0.0', true],
  ])('names the one taken on %s, open: %s', async (address, open) => {
    const port = await take(address);
    await expect(check([port], open)).rejects.toThrow(
      `The port ${port} is already in use on this computer. Choose another one`
    );
  });

  it('finds one that only answers at the address localhost can have', async () => {
    // Such as the server of a web project. Not every computer has IPv6.
    const port = await take('::1').catch(() => null);
    if (port === null) return;
    await expect(check([port])).rejects.toThrow(`port ${port} `);
  });

  it('looks at all of them', async () => {
    const [free, taken] = [await take('127.0.0.1'), await take('127.0.0.1')];
    await new Promise((resolve) => servers.shift()!.close(resolve));
    await expect(check([free, taken])).rejects.toThrow(`port ${taken} `);
  });

  it.each([
    ['win32', '127.0.0.1'],
    ['darwin', '127.0.0.1'],
    ['linux', '0.0.0.0'],
  ])('on %s listens on %s, for the firewall', async (platform, address) => {
    const port = await take('127.0.0.1');
    await new Promise((resolve) => servers.pop()!.close(resolve));
    vi.stubGlobal('process', { ...process, platform });
    const listen = vi.spyOn(net.Server.prototype, 'listen');
    await check([port], true);
    expect(listen.mock.calls.map((call) => call[1])).toEqual([address]);
  });

  it('looks only at the address that a file says', async () => {
    // The other addresses of the computer can have the same port.
    const port = await take('127.0.0.1');
    const listen = vi.spyOn(net.Server.prototype, 'listen');
    const connect = vi.spyOn(net, 'connect');
    vi.stubGlobal('process', { ...process, platform: 'win32' });
    const there = [{ hostPort: port, address: '127.0.0.2' }];
    await expect(assertPortsFree(there)).resolves.toBeUndefined();
    expect(connect).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ host: '127.0.0.2' })
    );
    // On Windows and macOS the firewall would ask.
    expect(listen).not.toHaveBeenCalled();
  });

  it('looks at no address of another computer', async () => {
    const connect = vi.spyOn(net, 'connect');
    const listen = vi.spyOn(net.Server.prototype, 'listen');
    // One of the addresses for examples: no computer has it.
    const there = [{ hostPort: 80, address: '192.0.2.1' }];
    await expect(assertPortsFree(there)).resolves.toBeUndefined();
    expect(connect).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
  });

  it('looks at the address that this computer has in a network', async () => {
    const own = Object.values(os.networkInterfaces())
      .flat()
      .find((one) => one?.family === 'IPv4' && !one.internal);
    if (!own) return;
    const port = await take(own.address);
    await expect(
      assertPortsFree([{ hostPort: port, address: own.address }])
    ).rejects.toThrow(`port ${port} `);
  });

  it('does not wait for a port that says nothing', async () => {
    vi.spyOn(net, 'connect').mockImplementation(() => {
      const socket = new net.Socket();
      queueMicrotask(() => socket.emit('timeout'));
      return socket;
    });
    const port = await take('127.0.0.1');
    await new Promise((resolve) => servers.pop()!.close(resolve));
    await expect(check([port])).resolves.toBeUndefined();
  });

  it('says that Windows keeps a port', async () => {
    refuseWith('EACCES');
    vi.stubGlobal('process', { ...process, platform: 'win32' });
    await expect(check([9800])).rejects.toThrow(
      'Windows keeps the port 9800 for itself. Choose another one'
    );
  });

  it('leaves to Docker a port that only Shoal cannot have', async () => {
    refuseWith('EACCES');
    vi.stubGlobal('process', { ...process, platform: 'linux' });
    await expect(check([80])).resolves.toBeUndefined();
    expect(log.info).toHaveBeenCalledWith('[ClusterManager] Port 80: EACCES');
  });
});
