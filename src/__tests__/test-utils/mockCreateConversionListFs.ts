import { jest } from '@jest/globals';
import { resolve } from 'path';

/** Default fs mock for createConversionList tests (empty output tree). */
export const createConversionListFsMock = () => ({
  existsSync: jest.fn(),
  mkdirSync: jest.fn(),
  readdirSync: jest.fn(() => [] as string[]),
  statSync: jest.fn(() => ({ isDirectory: () => false })),
});

/** Simulate existing output files in a flat directory for conflict tests. */
export function mockExistingFilesInDir(
  readdirSync: jest.Mock,
  statSync: jest.Mock,
  dirPath: string,
  fileNames: string[]
): void {
  readdirSync.mockImplementation((dir: string) => {
    // The code under test builds paths with the platform's separators.
    if (resolve(String(dir)) === resolve(dirPath)) return fileNames;
    return [];
  });
  statSync.mockImplementation(() => ({
    isDirectory: () => false,
  }));
}
