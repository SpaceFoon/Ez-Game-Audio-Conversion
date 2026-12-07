/** getMetaData: ffprobe failure reporting and WAV smpl loops. */
import {
  describe,
  it,
  expect,
  jest,
  beforeAll,
  beforeEach,
  afterAll,
} from '@jest/globals';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const spawnSync = jest.fn<(...args: unknown[]) => unknown>();
jest.unstable_mockModule('child_process', () => ({ spawnSync }));
jest.unstable_mockModule('../../utils.js', () => ({
  platformSlug: 'linux',
  findBinary: jest.fn(() => '/mock/ffprobe'),
  addToLog: jest.fn(async () => true),
}));
const logError = jest.fn();
jest.unstable_mockModule('../../logger.js', () => ({
  default: { log: jest.fn(), warn: jest.fn(), error: logError },
}));

const { getMetaData } = await import('../../metadataService.js');
const { writeWavSmplLoop } = await import('../../wavLoops.js');

/** A 16-bit mono WAV with 1000 silent samples. */
const wavBytes = (): Buffer => {
  const b = Buffer.alloc(44 + 2000);
  b.write('RIFF', 0);
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24);
  b.writeUInt32LE(88200, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(2000, 40);
  return b;
};

let dir: string;
let looped: string;
let plain: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ezga-probe-'));
  looped = join(dir, 'looped.wav');
  plain = join(dir, 'plain.wav');
  writeFileSync(looped, wavBytes());
  writeFileSync(plain, wavBytes());
  expect(writeWavSmplLoop(looped, 100, 500)).toBe(true);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => jest.clearAllMocks());

const probeReturns = (report: unknown) =>
  spawnSync.mockReturnValue({ status: 0, stdout: JSON.stringify(report) });

const wavReport = (format: object = {}, stream: object = {}) => ({
  streams: [{ codec_type: 'audio', ...stream }],
  format: { format_name: 'wav', ...format },
});

describe('getMetaData WAV smpl loops', () => {
  it('exposes the smpl loop as LOOPSTART/LOOPLENGTH tags', async () => {
    probeReturns(wavReport());
    const result = await getMetaData(looped);
    expect(result?.format?.tags).toEqual({
      LOOPSTART: '100',
      LOOPLENGTH: '500',
    });
  });

  it('keeps the tags the file already had', async () => {
    probeReturns(wavReport({ tags: { title: 'Theme' } }));
    const result = await getMetaData(looped);
    expect(result?.format?.tags).toEqual({
      title: 'Theme',
      LOOPSTART: '100',
      LOOPLENGTH: '500',
    });
  });

  it.each([
    ['format', wavReport({ tags: { LOOPSTART: '7' } })],
    ['stream', wavReport({}, { tags: { loop_start: '7' } })],
  ])('lets a %s loop tag win over the smpl chunk', async (_where, report) => {
    probeReturns(report);
    const result = await getMetaData(looped);
    expect(result).toEqual(report);
  });

  it('still reads the smpl chunk when only unrelated tags exist', async () => {
    probeReturns(wavReport({}, { tags: { title: 'Theme' } }));
    const result = await getMetaData(looped);
    expect(result?.format?.tags?.LOOPSTART).toBe('100');
  });

  it.each([['mp3'], [undefined]])(
    'ignores the smpl chunk when ffprobe reports format %s',
    async (formatName) => {
      probeReturns(wavReport({ format_name: formatName }));
      const result = await getMetaData(looped);
      expect(result?.format?.tags).toBeUndefined();
    }
  );

  it('adds no tags to a WAV without a loop', async () => {
    probeReturns(wavReport());
    const result = await getMetaData(plain);
    expect(result?.format?.tags).toBeUndefined();
  });

  it('returns the report when it has no format section', async () => {
    probeReturns({ streams: [] });
    expect(await getMetaData(looped)).toEqual({ streams: [] });
  });
});

describe('getMetaData ffprobe invocation', () => {
  it('asks for format and streams as JSON with a timeout and a large buffer', async () => {
    probeReturns(wavReport());
    await getMetaData(plain);
    expect(spawnSync).toHaveBeenCalledWith(
      '/mock/ffprobe',
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        plain,
      ],
      { encoding: 'utf8', timeout: 60000, maxBuffer: 67108864 }
    );
  });

  it.each([
    [
      'the spawn error, even with usable output',
      { error: new Error('ETIMEDOUT'), status: 0, stdout: '{}' },
      'ETIMEDOUT',
    ],
    [
      'trimmed stderr on a non-zero exit',
      { status: 1, stderr: '  Invalid data found\n', stdout: '{}' },
      'Invalid data found',
    ],
    [
      'the exit code when stderr is empty',
      { status: 3, stderr: '', stdout: '{}' },
      'ffprobe failed (code 3)',
    ],
    ['missing output', { status: 0, stdout: '' }, 'ffprobe returned no output'],
  ])('returns null and reports %s', async (_name, output, message) => {
    spawnSync.mockReturnValue(output);
    expect(await getMetaData(plain)).toBeNull();
    expect(logError).toHaveBeenCalledWith('Error running ffprobe:', message);
  });
});
