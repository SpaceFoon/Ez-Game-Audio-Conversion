/** Inside a worker thread, cleanup warnings go to the parent, not to a CSV. */
import { describe, it, expect, jest } from '@jest/globals';
import type { AudioMetadata } from '../../types/metadata.js';

const postMessage = jest.fn();
jest.unstable_mockModule('worker_threads', () => ({
  isMainThread: false,
  parentPort: { postMessage },
}));
const addToLog = jest.fn(async () => true);
jest.unstable_mockModule('../../utils.js', () => ({
  platformSlug: 'linux',
  findBinary: jest.fn(),
  addToLog,
}));
jest.unstable_mockModule('../../logger.js', () => ({
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const { getLoopPoints } = await import('../../metadataService.js');

describe('metadata warnings from a worker thread', () => {
  it('posts the warning to the parent and writes no log file itself', () => {
    getLoopPoints({
      format: { tags: { LOOPSTART: 'abc' } },
    } as unknown as AudioMetadata);

    expect(postMessage).toHaveBeenCalledWith({
      type: 'warning',
      data: 'Ignored invalid loop tag LOOPSTART="abc" (expected a whole, non-negative sample number).',
    });
    expect(addToLog).not.toHaveBeenCalled();
  });
});
