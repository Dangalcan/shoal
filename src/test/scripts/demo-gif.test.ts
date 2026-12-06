// @vitest-environment node
/**
 * scripts/demo-gif.js: reads the frame list, then calls ffmpeg with smaller
 * sizes until the GIF fits. ffmpeg is replaced by a stub that writes a file
 * of the size the test chooses.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import fs from 'fs';
import os from 'os';
import path from 'path';

type Exec = (file: string, args: string[], options: object) => void;
interface DemoGifScript {
  ATTEMPTS: [number, number][];
  MAX_BYTES: number;
  readFrameList: (list: string) => { frames: number; seconds: number };
  pathsFromArgs: (args: string[]) => { framesPath: string; outPath: string };
  main: (options: {
    framesPath: string;
    outPath: string;
    exec?: Exec;
    log?: (message: string) => void;
  }) => { width: number; fps: number; bytes: number };
}

const script = createRequire(import.meta.url)(
  '../../../scripts/demo-gif.js'
) as DemoGifScript;
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

const FRAMES = [
  "file 'f1.png'",
  'duration 0.5',
  "file 'f2.png'",
  'duration 1.25',
  "file 'f2.png'",
].join('\n');

describe('demo-gif script', () => {
  let dir: string;
  let framesPath: string;
  let outPath: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-gif-'));
    framesPath = path.join(dir, 'frames.txt');
    outPath = path.join(dir, 'out', 'demo.gif');
    fs.writeFileSync(framesPath, FRAMES);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** An ffmpeg that writes files of these sizes, one per call. */
  const ffmpegWriting = (...sizes: number[]) =>
    vi.fn<Exec>((_file, args) => {
      const size = sizes.shift() ?? 0;
      fs.writeFileSync(args[args.length - 1]!, Buffer.alloc(size));
    });

  it('counts the frames and adds up their durations', () => {
    expect(script.readFrameList(FRAMES)).toEqual({ frames: 3, seconds: 1.75 });
    expect(script.readFrameList('')).toEqual({ frames: 0, seconds: 0 });
  });

  it('keeps the first size that fits', () => {
    const exec = ffmpegWriting(1024);
    const log = vi.fn();

    const result = script.main({ framesPath, outPath, exec, log });

    expect(result).toEqual({ width: 1280, fps: 12, bytes: 1024 });
    expect(exec).toHaveBeenCalledTimes(1);
    const [file, args] = exec.mock.calls[0]!;
    expect(file).toBe('ffmpeg');
    expect(args).toEqual(
      expect.arrayContaining(['-f', 'concat', '-i', framesPath, outPath])
    );
    expect(args[args.indexOf('-vf') + 1]).toMatch(/^fps=12,scale=1280:-1/);
    expect(log).toHaveBeenCalledWith('3 frames, 1.8s');
    expect(log).toHaveBeenCalledWith('1280px @ 12 fps: 0.00 MB');
  });

  it('tries smaller widths and frame rates until the GIF fits', () => {
    const tooBig = script.MAX_BYTES + 1;
    const exec = ffmpegWriting(tooBig, tooBig, tooBig, script.MAX_BYTES);

    const result = script.main({ framesPath, outPath, exec, log: vi.fn() });

    expect(exec).toHaveBeenCalledTimes(4);
    expect(result).toMatchObject({ width: 960, fps: 10 });
  });

  it('gives up when even the smallest attempt is too big', () => {
    const exec = ffmpegWriting(
      ...script.ATTEMPTS.map(() => script.MAX_BYTES + 1)
    );

    expect(() =>
      script.main({ framesPath, outPath, exec, log: vi.fn() })
    ).toThrow('The GIF stays above 5 MB; shorten the tour');
    expect(exec).toHaveBeenCalledTimes(script.ATTEMPTS.length);
  });

  it('refuses a list without frames before calling ffmpeg', () => {
    fs.writeFileSync(framesPath, 'duration 1\n');
    const exec = ffmpegWriting();

    expect(() => script.main({ framesPath, outPath, exec })).toThrow(
      `No frames listed in ${framesPath}`
    );
    expect(exec).not.toHaveBeenCalled();
  });

  it('logs to the console by default', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    script.main({ framesPath, outPath, exec: ffmpegWriting(1) });
    expect(log).toHaveBeenCalledWith('3 frames, 1.8s');
    log.mockRestore();
  });

  it('reads the paths from the command line, or uses the defaults', () => {
    expect(script.pathsFromArgs(['a.txt', 'b.gif'])).toEqual({
      framesPath: path.resolve('a.txt'),
      outPath: path.resolve('b.gif'),
    });
    expect(script.pathsFromArgs([])).toEqual({
      framesPath: path.join(REPO_ROOT, 'test-results', 'demo', 'frames.txt'),
      outPath: path.join(REPO_ROOT, 'docs', 'images', 'demo.gif'),
    });
  });
});
