import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from '@jest/globals';
import type { Mock } from 'jest-mock';

// ESM mocks must be declared BEFORE dynamic imports
jest.unstable_mockModule('../getUserInput.js', () => ({
  default: jest.fn(),
}));

jest.unstable_mockModule('../searchFiles.js', () => ({
  default: jest.fn(),
}));

jest.unstable_mockModule('../createConversionList.js', () => ({
  default: jest.fn(),
}));

jest.unstable_mockModule('../converterManager.js', () => ({
  convertFiles: jest.fn(),
}));

jest.unstable_mockModule('../finalize.js', () => ({
  default: jest.fn(),
}));

jest.unstable_mockModule('cfonts', () => ({
  default: { say: jest.fn() },
  say: jest.fn(),
}));

jest.unstable_mockModule('os', () => ({
  default: {
    platform: jest.fn(() => 'win32'),
    arch: jest.fn(() => 'x64'),
    cpus: jest.fn(() => [1, 2, 3, 4]),
    release: jest.fn(() => 'test'),
  },
  platform: jest.fn(() => 'win32'),
  arch: jest.fn(() => 'x64'),
  cpus: jest.fn(() => [1, 2, 3, 4]),
  release: jest.fn(() => 'test'),
}));

jest.unstable_mockModule('dotenv', () => ({
  default: { config: jest.fn() },
  config: jest.fn(),
}));

// These tests mock the whole pipeline, so they must not depend on real ffmpeg
// binaries being in ffmpeg-bin/.
const findBinaryMock = jest.fn<(name: string) => string | null>();
const actualUtils = await import('../utils.js');
jest.unstable_mockModule('../utils.js', () => ({
  ...actualUtils,
  findBinary: findBinaryMock,
}));

// Dynamic imports after mock declarations
const { default: getUserInput } = await import('../getUserInput.js');
const { default: searchFiles } = await import('../searchFiles.js');
const { default: createConversionList } =
  await import('../createConversionList.js');
const { convertFiles } = await import('../converterManager.js');
const { default: finalize } = await import('../finalize.js');
const { default: ExitProgramError } = await import('../exitProgramError.js');
const { default: runApp } = await import('../app.js');
const { rl } = await import('../utils.js');

describe('app.js', () => {
  let originalEnv: typeof globalThis.env | undefined;
  let logSpy: ReturnType<typeof jest.spyOn>;
  let errorSpy: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    jest.clearAllMocks();
    originalEnv = globalThis.env;
    findBinaryMock.mockImplementation((name) => `/mock/${name}`);

    // Default mock implementations - cast through unknown to avoid strict type checking
    (getUserInput as unknown as Mock<() => Promise<object>>).mockResolvedValue(
      {}
    );
    (searchFiles as unknown as Mock<() => Promise<string[]>>).mockResolvedValue(
      ['file1']
    );
    (
      createConversionList as unknown as Mock<() => Promise<string[]>>
    ).mockResolvedValue(['file2']);
    (convertFiles as unknown as Mock<() => Promise<object>>).mockResolvedValue({
      failedFiles: [],
      successfulFiles: ['file2'],
      jobStartTime: 0,
    });
    (finalize as unknown as Mock<() => Promise<boolean>>).mockResolvedValue(
      false
    );

    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    globalThis.env = originalEnv!;
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('runs the happy path (all promises resolve)', async () => {
    await runApp();

    expect(getUserInput).toHaveBeenCalled();
    expect(searchFiles).toHaveBeenCalled();
    expect(createConversionList).toHaveBeenCalled();
    expect(convertFiles).toHaveBeenCalled();
    expect(finalize).toHaveBeenCalled();
  });

  it('stops before asking anything when ffmpeg is missing', async () => {
    const previousExitCode = process.exitCode;
    findBinaryMock.mockReturnValue(null);

    await runApp();

    expect(getUserInput).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('ffmpeg and ffprobe not found')
    );
    expect(process.exitCode).toBe(1);
    process.exitCode = previousExitCode;
  });

  it('continues after ExitProgramError and stops when finalize returns false', async () => {
    (
      getUserInput as unknown as Mock<() => Promise<object>>
    ).mockRejectedValueOnce(new ExitProgramError('EXIT_PROGRAM:1'));

    await runApp();

    expect(getUserInput).toHaveBeenCalledTimes(2);
    expect(searchFiles).toHaveBeenCalledTimes(1);
    expect(createConversionList).toHaveBeenCalledTimes(1);
    expect(convertFiles).toHaveBeenCalledTimes(1);
    expect(finalize).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('uses the command-line path only on the first run', async () => {
    (finalize as unknown as Mock<() => Promise<boolean>>)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    (
      getUserInput as unknown as Mock<() => Promise<object>>
    ).mockRejectedValueOnce(new ExitProgramError('EXIT_PROGRAM:0'));

    await runApp();

    const calls = (getUserInput as unknown as Mock<() => Promise<object>>).mock
      .calls as unknown[][];
    expect(calls).toHaveLength(3);
    expect(calls[0]?.[1]).toEqual({ useCliArg: true });
    expect(calls[1]?.[1]).toEqual({ useCliArg: false });
    expect(calls[2]?.[1]).toEqual({ useCliArg: false });
  });

  it('closes the prompt and sets a failing exit code after a fatal error', async () => {
    const closeSpy = jest.spyOn(rl, 'close');
    const previousExitCode = process.exitCode;
    (searchFiles as unknown as Mock<() => Promise<never>>).mockRejectedValue(
      new Error('boom')
    );

    await runApp();

    expect(closeSpy).toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    process.exitCode = previousExitCode;
    closeSpy.mockRestore();
  });

  it('repeats the pipeline while finalize returns true', async () => {
    (finalize as unknown as Mock<() => Promise<boolean>>)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    await runApp();

    expect(getUserInput).toHaveBeenCalledTimes(3);
    expect(searchFiles).toHaveBeenCalledTimes(3);
    expect(createConversionList).toHaveBeenCalledTimes(3);
    expect(convertFiles).toHaveBeenCalledTimes(3);
    expect(finalize).toHaveBeenCalledTimes(3);
  });

  it('handles errors in the promise chain', async () => {
    (getUserInput as unknown as Mock<() => Promise<never>>).mockRejectedValue(
      new Error('fail')
    );

    await runApp();

    expect(errorSpy).toHaveBeenCalled();
  });

  it('logs a fatal error and stops when searchFiles fails', async () => {
    const fatalError = new Error('search failed');
    (
      searchFiles as unknown as Mock<() => Promise<never>>
    ).mockRejectedValueOnce(fatalError);

    await runApp();

    expect(getUserInput).toHaveBeenCalledTimes(1);
    expect(searchFiles).toHaveBeenCalledTimes(1);
    expect(createConversionList).not.toHaveBeenCalled();
    expect(convertFiles).not.toHaveBeenCalled();
    expect(finalize).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith('Fatal Error', fatalError);
  });

  it('logs a fatal error and stops when convertFiles fails', async () => {
    const fatalError = new Error('convert failed');
    (
      convertFiles as unknown as Mock<() => Promise<never>>
    ).mockRejectedValueOnce(fatalError);

    await runApp();

    expect(getUserInput).toHaveBeenCalledTimes(1);
    expect(searchFiles).toHaveBeenCalledTimes(1);
    expect(createConversionList).toHaveBeenCalledTimes(1);
    expect(convertFiles).toHaveBeenCalledTimes(1);
    expect(finalize).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith('Fatal Error', fatalError);
  });

  it('logs a fatal error and stops when createConversionList fails', async () => {
    const fatalError = new Error('list failed');
    (
      createConversionList as unknown as Mock<() => Promise<never>>
    ).mockRejectedValueOnce(fatalError);

    await runApp();

    expect(getUserInput).toHaveBeenCalledTimes(1);
    expect(searchFiles).toHaveBeenCalledTimes(1);
    expect(createConversionList).toHaveBeenCalledTimes(1);
    expect(convertFiles).not.toHaveBeenCalled();
    expect(finalize).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith('Fatal Error', fatalError);
  });

  it('does not reinitialize globalThis.env if already set', async () => {
    (globalThis as Record<string, unknown>).env = { already: true };

    await runApp();

    expect(globalThis.env).toEqual({ already: true });
  });

  it('logs debug mode when env.isDebug is true', async () => {
    const debugSpy = jest.spyOn(console, 'debug').mockImplementation(() => {});

    globalThis.env = {
      isDebug: true,
      isDev: false,
      isPkg: false,
      isWindows: true,
      isMac: false,
      isLinux: false,
      arch: 'x64',
      platform: 'win32',
      cpuCount: 4,
    };

    await runApp();

    expect(debugSpy).toHaveBeenCalledWith('debug mode');
    expect(debugSpy).toHaveBeenCalledWith('stdin is TTY:', process.stdin.isTTY);
    expect(debugSpy).toHaveBeenCalledWith(
      'stdout is TTY:',
      process.stdout.isTTY
    );

    debugSpy.mockRestore();
  });

  it('logs dev mode if env.isDev is true', async () => {
    globalThis.env = {
      isDebug: false,
      isDev: true,
      isPkg: false,
      isWindows: true,
      isMac: false,
      isLinux: false,
      arch: 'x64',
      platform: 'win32',
      cpuCount: 4,
    };

    await runApp();

    expect(logSpy).toHaveBeenCalledWith('in dev mode');
  });

  it('writes to process.stdout for terminal title', async () => {
    const writeSpy = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);

    await runApp();

    expect(writeSpy).toHaveBeenCalledWith('\x1b]0;EZ Game Audio\x1b\x5c');
    expect(writeSpy).toHaveBeenCalledWith('\x1b]2;EZ Game Audio\x1b\x5c');

    writeSpy.mockRestore();
  });
});
