import { jest, describe, it, expect, beforeEach } from '@jest/globals';

// ESM mocks must be declared BEFORE dynamic imports
jest.unstable_mockModule('fs', () => ({
  readdirSync: jest.fn(),
  statSync: jest.fn(),
  realpathSync: jest.fn((p: string) => p),
  // Present so utils.js (imported transitively) can link its fs named imports.
  openSync: jest.fn(),
  closeSync: jest.fn(),
  existsSync: jest.fn(),
  appendFileSync: jest.fn(),
  writeFileSync: jest.fn(),
  mkdirSync: jest.fn(),
}));

jest.unstable_mockModule('chalk', () => ({
  default: {
    whiteBright: {
      bold: jest.fn((text) => text),
    },
    white: jest.fn((text) => text),
    gray: jest.fn((text) => text),
  },
  whiteBright: {
    bold: jest.fn((text) => text),
  },
  white: jest.fn((text) => text),
  gray: jest.fn((text) => text),
}));

// Dynamic imports after mock declarations
const {
  readdirSync: _readdirSync,
  statSync: _statSync,
  realpathSync: _realpathSync,
} = await import('fs');
const { join } = await import('path');
const { default: searchFiles, MAX_WALK_DEPTH } =
  await import('../searchFiles.js');
const { getSearchErrors, clearSearchErrors } = await import('../utils.js');

describe('searchFiles', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearSearchErrors();
    // Reset console.log to avoid polluting test output
    console.log = jest.fn();
  });

  it('should find files with matching extensions', async () => {
    // Mock file structure
    _readdirSync.mockReturnValueOnce(['file1.mp3', 'file2.txt', 'subdir']);
    _readdirSync.mockReturnValueOnce(['file3.wav', 'file4.jpg']);

    // Mock file stats
    _statSync
      .mockImplementationOnce((_path) => ({
        isDirectory: () => false,
        isFile: () => true, // file1.mp3
      }))
      .mockImplementationOnce((_path) => ({
        isDirectory: () => false,
        isFile: () => true, // file2.txt
      }))
      .mockImplementationOnce((_path) => ({
        isDirectory: () => true,
        isFile: () => false, // subdir
      }))
      .mockImplementationOnce((_path) => ({
        isDirectory: () => false,
        isFile: () => true, // file3.wav
      }))
      .mockImplementationOnce((_path) => ({
        isDirectory: () => false,
        isFile: () => true, // file4.jpg
      }));

    const settings = {
      inputFilePath: '/test/dir',
      inputFormats: ['mp3', 'wav'],
    };

    const result = await searchFiles(settings);
    const expectedFile1 = join('/test/dir', 'file1.mp3');
    const expectedFile2 = join('/test/dir', 'subdir', 'file3.wav');

    // Should find file1.mp3 and file3.wav
    expect(result).toHaveLength(2);
    expect(result.some((file) => file.endsWith(expectedFile1))).toBe(true);
    expect(result.some((file) => file.endsWith(expectedFile2))).toBe(true);
    expect(result.every((file) => !file.endsWith('file2.txt'))).toBe(true);
    expect(
      result.every((file) => !file.endsWith(join('subdir', 'file4.jpg')))
    ).toBe(true);
  });

  it('should return an empty array when no matching files are found', async () => {
    // Mock empty directory
    _readdirSync.mockReturnValueOnce(['file1.txt', 'file2.jpg']);

    // Mock stats
    _statSync.mockImplementation((_path) => ({
      isDirectory: () => false,
      isFile: () => true,
    }));

    const settings = {
      inputFilePath: '/test/dir',
      inputFormats: ['mp3', 'wav'],
    };

    const result = await searchFiles(settings);

    // Should not find any files
    expect(result).toHaveLength(0);
  });

  it('returns an empty array for an empty directory', async () => {
    _readdirSync.mockReturnValueOnce([]);

    const settings = {
      inputFilePath: '/test/empty',
      inputFormats: ['mp3', 'wav'],
    };

    const result = await searchFiles(settings);

    expect(result).toEqual([]);
    expect(_readdirSync).toHaveBeenCalledWith('/test/empty');
  });

  it('recursively finds matching files in deeply nested folders', async () => {
    _readdirSync
      .mockReturnValueOnce(['level1', 'root.wav'])
      .mockReturnValueOnce(['level2', 'ignore.txt'])
      .mockReturnValueOnce(['level3', 'deep.mp3'])
      .mockReturnValueOnce(['final.flac']);

    const isDir = (targetPath: unknown) =>
      String(targetPath).endsWith('level1') ||
      String(targetPath).endsWith('level2') ||
      String(targetPath).endsWith('level3');
    _statSync.mockImplementation((targetPath) => ({
      isDirectory: () => isDir(targetPath),
      isFile: () => !isDir(targetPath),
    }));

    const result = await searchFiles({
      inputFilePath: '/test/root',
      inputFormats: ['wav', 'mp3', 'flac'],
    });

    expect(result).toEqual([
      join('/test/root', 'level1', 'level2', 'level3', 'final.flac'),
      join('/test/root', 'level1', 'level2', 'deep.mp3'),
      join('/test/root', 'root.wav'),
    ]);
  });

  it('matches mixed-case file extensions', async () => {
    _readdirSync.mockReturnValueOnce(['Song.WAV', 'theme.Mp3', 'notes.txt']);
    _statSync.mockImplementation(() => ({
      isDirectory: () => false,
      isFile: () => true,
    }));

    const result = await searchFiles({
      inputFilePath: '/test/case',
      inputFormats: ['wav', 'mp3'],
    });

    expect(result).toEqual([
      join('/test/case', 'Song.WAV'),
      join('/test/case', 'theme.Mp3'),
    ]);
  });

  it('matches files based on the final extension when names contain multiple dots', async () => {
    _readdirSync.mockReturnValueOnce([
      'track.backup.wav',
      'voice.temp.mp3',
      'archive.wav.zip',
    ]);
    _statSync.mockImplementation(() => ({
      isDirectory: () => false,
      isFile: () => true,
    }));

    const result = await searchFiles({
      inputFilePath: '/test/double-ext',
      inputFormats: ['wav', 'mp3'],
    });

    expect(result).toEqual([
      join('/test/double-ext', 'track.backup.wav'),
      join('/test/double-ext', 'voice.temp.mp3'),
    ]);
  });

  it('skips files without an extension', async () => {
    _readdirSync.mockReturnValueOnce(['README', 'LICENSE', 'theme.ogg']);
    _statSync.mockImplementation(() => ({
      isDirectory: () => false,
      isFile: () => true,
    }));

    const result = await searchFiles({
      inputFilePath: '/test/no-ext',
      inputFormats: ['ogg'],
    });

    expect(result).toEqual([join('/test/no-ext', 'theme.ogg')]);
  });

  it('does not match MIDI files when searching for standard audio formats', async () => {
    _readdirSync.mockReturnValueOnce(['theme.mid', 'theme.midi', 'song.mp3']);
    _statSync.mockImplementation(() => ({
      isDirectory: () => false,
      isFile: () => true,
    }));

    const result = await searchFiles({
      inputFilePath: '/test/midi',
      inputFormats: ['mp3', 'wav', 'ogg'],
    });

    expect(result).toEqual([join('/test/midi', 'song.mp3')]);
  });

  it('truncates terminal display when more than 200 files are matched', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const files = Array.from(
      { length: 201 },
      (_, index) => `track-${index}.mp3`
    );
    _readdirSync.mockReturnValueOnce(files);
    _statSync.mockImplementation(() => ({
      isDirectory: () => false,
      isFile: () => true,
    }));

    const result = await searchFiles({
      inputFilePath: '/test/huge',
      inputFormats: ['mp3'],
    });

    expect(result).toHaveLength(201);
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('... and 181 more files')
    );
    logSpy.mockRestore();
  });

  it('handles large flat directories without truncating the result set', async () => {
    const files = Array.from(
      { length: 250 },
      (_, index) => `track-${index}.mp3`
    );
    _readdirSync.mockReturnValueOnce(files);
    _statSync.mockImplementation(() => ({
      isDirectory: () => false,
      isFile: () => true,
    }));

    const result = await searchFiles({
      inputFilePath: '/test/large',
      inputFormats: ['mp3'],
    });

    expect(result).toHaveLength(250);
    expect(result[0]).toBe(join('/test/large', 'track-0.mp3'));
    expect(result[249]).toBe(join('/test/large', 'track-249.mp3'));
  });

  it('returns the configured single file immediately in single-file mode', async () => {
    const result = await searchFiles({
      inputFilePath: '/ignored',
      inputFormats: ['wav'],
      singleFileMode: true,
      singleFilePath: '/music/special track.wav',
    });

    expect(result).toEqual(['/music/special track.wav']);
    expect(_readdirSync).not.toHaveBeenCalled();
  });

  it('skips unreadable directories and records the error without aborting', async () => {
    _readdirSync
      .mockReturnValueOnce(['good.mp3', 'locked-subdir'])
      .mockImplementationOnce(() => {
        throw new Error('EACCES: permission denied');
      });
    _statSync.mockImplementation((targetPath) => ({
      isDirectory: () => String(targetPath).endsWith('locked-subdir'),
      isFile: () => !String(targetPath).endsWith('locked-subdir'),
    }));

    const result = await searchFiles({
      inputFilePath: '/test/dir',
      inputFormats: ['mp3'],
    });

    expect(result).toEqual([join('/test/dir', 'good.mp3')]);
    expect(getSearchErrors()).toEqual([
      expect.objectContaining({
        path: join('/test/dir', 'locked-subdir'),
        message: expect.stringContaining('EACCES'),
      }),
    ]);
  });

  it('skips unreadable files and keeps matching other files', async () => {
    _readdirSync.mockReturnValueOnce(['good.mp3', 'broken.wav']);
    _statSync.mockImplementation((targetPath) => {
      if (String(targetPath).endsWith('broken.wav')) {
        throw new Error('EBUSY: resource busy');
      }
      return { isDirectory: () => false, isFile: () => true };
    });

    const result = await searchFiles({
      inputFilePath: '/test/dir',
      inputFormats: ['mp3', 'wav'],
    });

    expect(result).toEqual([join('/test/dir', 'good.mp3')]);
    expect(getSearchErrors()[0]).toEqual(
      expect.objectContaining({
        path: join('/test/dir', 'broken.wav'),
        message: expect.stringContaining('EBUSY'),
      })
    );
  });

  it(`stops descending past MAX_WALK_DEPTH (${MAX_WALK_DEPTH}) and records an error`, async () => {
    _readdirSync.mockReturnValue(['child'] as never);
    _statSync.mockReturnValue({
      isDirectory: () => true,
      isFile: () => false,
    } as ReturnType<typeof _statSync>);

    await searchFiles({
      inputFilePath: '/test/deep',
      inputFormats: ['wav'],
    });

    expect(_readdirSync.mock.calls.length).toBeLessThanOrEqual(
      MAX_WALK_DEPTH + 2
    );
    expect(
      getSearchErrors().some((error) =>
        error.message.includes(String(MAX_WALK_DEPTH))
      )
    ).toBe(true);
  });

  it('does not search an output folder that sits inside the input folder', async () => {
    const tree: Record<string, string[]> = {
      '/in': ['a.wav', 'out'],
      [join('/in', 'out')]: ['a.mp3'],
    };
    _readdirSync.mockImplementation((dir: string) => tree[String(dir)] ?? []);
    _statSync.mockImplementation((p: string) => ({
      isDirectory: () => String(p) in tree,
      isFile: () => !(String(p) in tree),
    }));

    const result = await searchFiles({
      inputFilePath: '/in',
      outputFilePath: join('/in', 'out'),
      inputFormats: ['wav', 'mp3'],
      outputFormats: ['mp3'],
      oggCodec: null,
      singleFileMode: false,
      singleFilePath: '',
    });

    expect(result).toEqual([join('/in', 'a.wav')]);
  });

  it('excludes the output folder for a relative input path when realpath fails', async () => {
    const tree: Record<string, string[]> = {
      in: ['a.wav', 'out'],
      [join('in', 'out')]: ['a.mp3'],
    };
    _readdirSync.mockImplementation((dir: string) => tree[String(dir)] ?? []);
    _statSync.mockImplementation((p: string) => ({
      isDirectory: () => String(p) in tree,
      isFile: () => !(String(p) in tree),
    }));
    const realpath = _realpathSync as unknown as jest.Mock;
    realpath.mockImplementation(() => {
      throw new Error('EPERM');
    });

    try {
      const result = await searchFiles({
        inputFilePath: 'in',
        outputFilePath: join('in', 'out'),
        inputFormats: ['wav', 'mp3'],
        outputFormats: ['mp3'],
        oggCodec: null,
        singleFileMode: false,
        singleFilePath: '',
      });

      expect(result).toEqual([join('in', 'a.wav')]);
    } finally {
      realpath.mockImplementation((p) => p);
    }
  });
});
