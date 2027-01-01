import { describe, it, expect } from 'vitest';
import { isSuccess, mapResult, Result } from './result';

describe('Result Utilities', () => {
  describe('isSuccess', () => {
    it('should return true for success result', () => {
      const result: Result<string> = { success: true, data: 'test' };
      expect(isSuccess(result)).toBe(true);
    });

    it('should return false for failure result', () => {
      const result: Result<string> = { success: false, error: 'error' };
      expect(isSuccess(result)).toBe(false);
    });

    it('should narrow type correctly', () => {
      const result: Result<string> = { success: true, data: 'test' };
      if (isSuccess(result)) {
        // TypeScript should verify this compiles
        const data: string = result.data;
        expect(data).toBe('test');
      }
    });
  });

  describe('mapResult', () => {
    it('should transform data for success result', () => {
      const result: Result<number> = { success: true, data: 10 };
      const mapped = mapResult(result, (n) => n * 2);
      expect(mapped).toEqual({ success: true, data: 20 });
    });

    it('should return original error for failure result', () => {
      const result: Result<number> = {
        success: false,
        error: 'original error',
      };
      const mapped = mapResult(result, (n: number) => n * 2);
      expect(mapped).toEqual({ success: false, error: 'original error' });
    });
  });
});
