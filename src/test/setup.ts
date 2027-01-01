import '@testing-library/jest-dom';
import { cleanup } from '@testing-library/react';
import { afterEach, expect, vi, beforeAll } from 'vitest';
import { mockToast } from './mocks/toast-mock';
import { createMockElectronAPI } from './utils/mocks';
import { takeReactMistakes, watchReactMistakes } from './utils/react-mistakes';

// Global mocks
vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: mockToast,
}));

watchReactMistakes();

// Cleanup after each test
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  // Last, so that a test that fails here leaves nothing for the next one.
  expect(takeReactMistakes(), 'what React says is wrong').toEqual([]);
});

// Global clipboard mock. `navigator` exists in jsdom and in Node >= 21; the
// guard keeps node-environment test files working on any supported Node.
export const writeTextMock = vi.fn(async () => {});
if (typeof navigator !== 'undefined') {
  Object.assign(navigator, {
    clipboard: { writeText: writeTextMock },
  });
} else {
  vi.stubGlobal('navigator', { clipboard: { writeText: writeTextMock } });
}

// Mock scrollIntoView and matchMedia (not available in jsdom)
if (typeof window !== 'undefined') {
  Element.prototype.scrollIntoView = vi.fn();

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(), // deprecated
      removeListener: vi.fn(), // deprecated
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

// Single source of truth for the mock Electron API
export const mockElectronAPI = createMockElectronAPI();

// Set up window.electron before all tests
beforeAll(() => {
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'electron', {
      value: mockElectronAPI,
      writable: true,
      configurable: true,
    });
  }
});
