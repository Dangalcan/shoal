import { spawnSync } from 'child_process';
import fs from 'fs';
import https from 'https';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';

/**
 * GitHub Releases of Dangalcan/shoal on this machine, with the answers
 * electron-updater asks github.com for: the feed, the latest release and the
 * files, which GitHub serves from another host and in parts.
 *
 * The app under test needs no change: `appArguments` are Chromium switches
 * that lead github.com here and accept the certificate of this server, and
 * of no other.
 */
export interface ReleaseServer {
  /** Makes a tag the latest release. Its files are in `<folder>/<tag>/`. */
  publish(tag: string): void;
  /** How many requests have come so far. */
  requests(): number;
  appArguments: string[];
  close(): Promise<void>;
}

const RELEASES = '/Dangalcan/shoal/releases';
const FILES = 'release-assets.githubusercontent.com';

/** A key, its certificate, and the hash Chromium knows the key by. */
function certificate(): { key: string; cert: string; hash: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-e2e-cert-'));
  try {
    const openssl = (args: string[], input?: Buffer): Buffer => {
      const result = spawnSync('openssl', args, { cwd: dir, input });
      if (result.status !== 0) {
        throw new Error(`openssl failed: ${String(result.stderr)}`);
      }
      return result.stdout;
    };
    openssl(
      `req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 2 -subj /CN=github.com -addext subjectAltName=DNS:github.com,DNS:${FILES}`.split(
        ' '
      )
    );
    const publicKey = openssl(
      'pkey -in key.pem -pubout -outform der'.split(' ')
    );
    return {
      key: fs.readFileSync(path.join(dir, 'key.pem'), 'utf-8'),
      cert: fs.readFileSync(path.join(dir, 'cert.pem'), 'utf-8'),
      hash: openssl('dgst -sha256 -binary'.split(' '), publicKey).toString(
        'base64'
      ),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function startReleaseServer(
  folder: string
): Promise<ReleaseServer> {
  let latest = '';
  let requests = 0;
  const { key, cert, hash } = certificate();

  const server = https.createServer({ key, cert }, (request, response) => {
    requests += 1;
    const { pathname } = new URL(request.url!, `https://${FILES}`);
    if (request.headers.host === FILES) {
      sendFile(path.join(folder, pathname), request.headers.range);
    } else if (pathname === `${RELEASES}.atom`) {
      response.end(
        `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>${latest}</title><link rel="alternate" type="text/html" href="https://github.com${RELEASES}/tag/${latest}"/><content type="html">Notes</content></entry></feed>`
      );
    } else if (pathname === `${RELEASES}/latest`) {
      response.end(JSON.stringify({ tag_name: latest }));
    } else if (pathname.startsWith(`${RELEASES}/download/`)) {
      const file = pathname.slice(`${RELEASES}/download`.length);
      response.writeHead(302, { location: `https://${FILES}${file}` }).end();
    } else {
      response.writeHead(404).end();
    }

    function sendFile(file: string, range: string | undefined): void {
      if (!fs.existsSync(file)) {
        response.writeHead(404).end();
        return;
      }
      const { size } = fs.statSync(file);
      const asked = /^bytes=(\d+)-(\d*)$/.exec(range ?? '');
      const start = asked ? Number(asked[1]) : 0;
      const end = asked?.[2] ? Number(asked[2]) : size - 1;
      response.writeHead(asked ? 206 : 200, {
        'accept-ranges': 'bytes',
        'content-length': end - start + 1,
        ...(asked && { 'content-range': `bytes ${start}-${end}/${size}` }),
      });
      fs.createReadStream(file, { start, end }).pipe(response);
    }
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as AddressInfo;

  return {
    publish: (tag) => {
      latest = tag;
    },
    requests: () => requests,
    appArguments: [
      `--host-resolver-rules=MAP github.com:443 127.0.0.1:${port}, MAP ${FILES}:443 127.0.0.1:${port}`,
      `--ignore-certificate-errors-spki-list=${hash}`,
    ],
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
