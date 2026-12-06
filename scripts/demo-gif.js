/**
 * README demo GIF
 *
 * Usage:
 *   node scripts/demo-gif.js [frames.txt] [output.gif]
 *
 * Runs after `playwright test -c e2e/demo.config.ts` (together:
 * `npm run demo-gif`). The spec captures the frames of a short tour of the
 * app, only during the moments worth keeping, and writes
 * `test-results/demo/frames.txt`, a list for ffmpeg's concat demuxer with
 * the real duration of every frame. This script joins the frames and
 * encodes a palette-optimised GIF. It needs ffmpeg on the PATH and keeps
 * the result under 5 MB by trying smaller widths and frame rates in turn.
 *
 * Default output: docs/images/demo.gif.
 */

'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MAX_BYTES = 5 * 1024 * 1024;
// Tried in order until the GIF fits: width in pixels and frames per second.
const ATTEMPTS = [
  [1280, 12],
  [1120, 12],
  [960, 12],
  [960, 10],
  [800, 10],
];

/** Frame count and total duration of an ffmpeg concat list. */
function readFrameList(list) {
  const frames = (list.match(/^file /gm) ?? []).length;
  const seconds = [...list.matchAll(/^duration ([\d.]+)/gm)].reduce(
    (sum, m) => sum + Number(m[1]),
    0
  );
  return { frames, seconds };
}

/** The paths given on the command line, or the defaults. */
function pathsFromArgs(args) {
  return {
    framesPath: path.resolve(
      args[0] ?? path.join(ROOT, 'test-results/demo/frames.txt')
    ),
    outPath: path.resolve(args[1] ?? path.join(ROOT, 'docs/images/demo.gif')),
  };
}

/**
 * Encodes the GIF, trying the ATTEMPTS in order until it fits. `exec` and
 * `log` are execFileSync and console.log; the tests pass their own.
 */
function main({ framesPath, outPath, exec = execFileSync, log = console.log }) {
  const list = fs.readFileSync(framesPath, 'utf8');
  const { frames, seconds } = readFrameList(list);
  if (frames === 0) throw new Error(`No frames listed in ${framesPath}`);
  log(`${frames} frames, ${seconds.toFixed(1)}s`);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  for (const [width, fps] of ATTEMPTS) {
    const filter =
      `fps=${fps},scale=${width}:-1:flags=lanczos,split[a][b];` +
      '[a]palettegen=stats_mode=diff[p];' +
      '[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle';
    exec(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        framesPath,
        '-vf',
        filter,
        '-loop',
        '0',
        outPath,
      ],
      { stdio: ['ignore', 'inherit', 'inherit'] }
    );
    const bytes = fs.statSync(outPath).size;
    log(`${width}px @ ${fps} fps: ${(bytes / 1024 / 1024).toFixed(2)} MB`);
    if (bytes <= MAX_BYTES) {
      log(`Wrote ${path.relative(ROOT, outPath)}`);
      return { width, fps, bytes };
    }
  }
  throw new Error(
    `The GIF stays above ${MAX_BYTES / 1024 / 1024} MB; shorten the tour`
  );
}

module.exports = { ATTEMPTS, MAX_BYTES, readFrameList, pathsFromArgs, main };

if (require.main === module) main(pathsFromArgs(process.argv.slice(2)));
