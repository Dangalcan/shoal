import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const api = {
  createCheckout: vi.fn(),
  getCheckoutStatus: vi.fn(),
  openExternal: vi.fn().mockResolvedValue({ success: true, data: true }),
};
const activateLicense = vi.fn().mockResolvedValue(undefined);
const install = vi.fn().mockResolvedValue(undefined);
const cancel = vi.fn().mockResolvedValue(undefined);
const prepareInstall = vi.fn();

vi.mock('../../../services/api-context', () => ({
  useApi: () => api,
}));
vi.mock('../../../features/plugins/PluginProvider', () => ({
  usePlugins: () => ({ activateLicense, prepareInstall }),
}));
vi.mock('sonner', () => ({
  toast: {
    loading: vi.fn(() => 'toast-id'),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

import { usePurchasePlugin } from '../../../features/marketplace/usePurchasePlugin';
import { toast } from 'sonner';

describe('usePurchasePlugin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prepareInstall.mockResolvedValue({ install, cancel });
  });

  it('brings the plugin, then runs checkout → open → poll → activate → install', async () => {
    api.createCheckout.mockResolvedValue({
      success: true,
      data: { sessionId: 'cs_1', url: 'https://pay.test/cs_1' },
    });
    api.getCheckoutStatus
      .mockResolvedValueOnce({ success: true, data: { status: 'pending' } })
      .mockResolvedValueOnce({
        success: true,
        data: { status: 'paid', licenseKey: 'LIC-XYZ' },
      });

    const { result } = renderHook(() =>
      usePurchasePlugin('paid-plugin', 'Paid', { pollIntervalMs: 0 })
    );

    await act(async () => {
      await result.current.handlePurchase();
    });

    expect(api.createCheckout).toHaveBeenCalledWith('paid-plugin');
    expect(api.openExternal).toHaveBeenCalledWith('https://pay.test/cs_1');
    expect(api.getCheckoutStatus).toHaveBeenCalledWith('cs_1');
    expect(activateLicense).toHaveBeenCalledWith('paid-plugin', 'LIC-XYZ');
    expect(prepareInstall).toHaveBeenCalledWith('paid-plugin');
    expect(prepareInstall).toHaveBeenCalledBefore(api.createCheckout);
    expect(install).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalled();
    expect(result.current.purchasing).toBe(false);
  });

  it('errors and does not install when checkout creation fails', async () => {
    api.createCheckout.mockResolvedValue({
      success: false,
      error: 'Seller payouts not set up',
    });

    const { result } = renderHook(() =>
      usePurchasePlugin('paid-plugin', 'Paid', { pollIntervalMs: 0 })
    );
    await act(async () => {
      await result.current.handlePurchase();
    });

    expect(api.openExternal).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalled();
  });

  it.each([
    [
      'when what it needs cannot be installed',
      () =>
        prepareInstall.mockRejectedValue(
          new Error('Paid needs the plugin "b", which cannot be installed')
        ),
      'error',
      'Paid needs the plugin "b", which cannot be installed',
    ],
    [
      'when the user does not want what it needs',
      () => prepareInstall.mockResolvedValue(null),
      'info',
      'Paid was not purchased.',
    ],
  ] as const)('starts no payment %s', async (_when, setup, kind, message) => {
    setup();
    const { result } = renderHook(() =>
      usePurchasePlugin('paid-plugin', 'Paid', { pollIntervalMs: 0 })
    );
    await act(async () => {
      await result.current.handlePurchase();
    });

    expect(api.createCheckout).not.toHaveBeenCalled();
    expect(toast[kind]).toHaveBeenCalledWith(message, { id: 'toast-id' });
    expect(result.current.purchasing).toBe(false);
  });

  it('reports a distinct timeout when payment never completes in the poll budget', async () => {
    api.createCheckout.mockResolvedValue({
      success: true,
      data: { sessionId: 'cs_2', url: 'https://pay.test/cs_2' },
    });
    api.getCheckoutStatus.mockResolvedValue({
      success: true,
      data: { status: 'pending' },
    });

    const { result } = renderHook(() =>
      usePurchasePlugin('paid-plugin', 'Paid', {
        pollIntervalMs: 0,
        maxPolls: 3,
      })
    );
    await act(async () => {
      await result.current.handlePurchase();
    });

    expect(api.getCheckoutStatus).toHaveBeenCalledTimes(3);
    expect(activateLicense).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('Payment was not confirmed'),
      expect.anything()
    );
    expect(result.current.purchasing).toBe(false);
  });

  it('cancelPurchase stops polling and shows a cancelled notice, not an error', async () => {
    api.createCheckout.mockResolvedValue({
      success: true,
      data: { sessionId: 'cs_4', url: 'https://pay.test/cs_4' },
    });
    let polls = 0;
    const { result } = renderHook(() =>
      usePurchasePlugin('paid-plugin', 'Paid', {
        pollIntervalMs: 0,
        maxPolls: 50,
      })
    );
    api.getCheckoutStatus.mockImplementation(async () => {
      polls++;
      // Cancel while the payment page is "open" and polling is underway.
      if (polls === 2) result.current.cancelPurchase();
      return { success: true, data: { status: 'pending' } };
    });

    await act(async () => {
      await result.current.handlePurchase();
    });

    expect(polls).toBeLessThan(50);
    expect(activateLicense).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining('cancelled'),
      expect.anything()
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(result.current.purchasing).toBe(false);
  });

  it('a new purchase after a cancel starts with a fresh cancel flag', async () => {
    api.createCheckout.mockResolvedValue({
      success: true,
      data: { sessionId: 'cs_5', url: 'https://pay.test/cs_5' },
    });
    api.getCheckoutStatus.mockResolvedValue({
      success: true,
      data: { status: 'paid', licenseKey: 'LIC-5' },
    });

    const { result } = renderHook(() =>
      usePurchasePlugin('paid-plugin', 'Paid', { pollIntervalMs: 0 })
    );

    // Cancel before any purchase, then purchase: must still complete.
    act(() => result.current.cancelPurchase());
    await act(async () => {
      await result.current.handlePurchase();
    });

    expect(activateLicense).toHaveBeenCalledWith('paid-plugin', 'LIC-5');
    expect(toast.success).toHaveBeenCalled();
  });

  it('reports a cancel during the last allowed poll as cancelled, not timed out', async () => {
    api.createCheckout.mockResolvedValue({
      success: true,
      data: { sessionId: 'cs_6', url: 'https://pay.test/cs_6' },
    });
    const { result } = renderHook(() =>
      usePurchasePlugin('paid-plugin', 'Paid', {
        pollIntervalMs: 0,
        maxPolls: 1,
      })
    );
    api.getCheckoutStatus.mockImplementation(async () => {
      result.current.cancelPurchase();
      return { success: true, data: { status: 'pending' } };
    });

    await act(async () => {
      await result.current.handlePurchase();
    });

    expect(api.getCheckoutStatus).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith(
      'Purchase of Paid cancelled. You have not been charged unless you completed the payment in the browser.',
      { id: 'toast-id' }
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(activateLicense).not.toHaveBeenCalled();
  });

  it('uses a generic message when checkout fails without one', async () => {
    api.createCheckout.mockResolvedValue({ success: false });

    const { result } = renderHook(() =>
      usePurchasePlugin('paid-plugin', 'Paid', { pollIntervalMs: 0 })
    );
    await act(async () => {
      await result.current.handlePurchase();
    });

    expect(toast.error).toHaveBeenCalledWith('Could not start checkout', {
      id: 'toast-id',
    });
    expect(api.openExternal).not.toHaveBeenCalled();
    expect(result.current.purchasing).toBe(false);
  });

  it('reports "Purchase failed" when something other than an Error is thrown', async () => {
    api.createCheckout.mockRejectedValue('network down');

    const { result } = renderHook(() =>
      usePurchasePlugin('paid-plugin', 'Paid', { pollIntervalMs: 0 })
    );
    await act(async () => {
      await result.current.handlePurchase();
    });

    expect(toast.error).toHaveBeenCalledWith('Purchase failed', {
      id: 'toast-id',
    });
    expect(install).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(result.current.purchasing).toBe(false);
  });

  it('states a timeout of several minutes in the plural', async () => {
    vi.useFakeTimers();
    try {
      api.createCheckout.mockResolvedValue({
        success: true,
        data: { sessionId: 'cs_7', url: 'https://pay.test/cs_7' },
      });
      api.getCheckoutStatus.mockResolvedValue({
        success: true,
        data: { status: 'pending' },
      });
      const { result } = renderHook(() =>
        usePurchasePlugin('paid-plugin', 'Paid', {
          pollIntervalMs: 60_000,
          maxPolls: 2,
        })
      );

      await act(async () => {
        const purchase = result.current.handlePurchase();
        await vi.advanceTimersByTimeAsync(120_000);
        await purchase;
      });

      expect(api.getCheckoutStatus).toHaveBeenCalledTimes(2);
      expect(toast.error).toHaveBeenCalledWith(
        'Payment was not confirmed after 2 minutes. If you completed it, contact support; otherwise try again.',
        { id: 'toast-id' }
      );
      expect(result.current.purchasing).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores concurrent clicks while purchasing', async () => {
    api.createCheckout.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                success: true,
                data: { sessionId: 'cs_3', url: 'u' },
              }),
            5
          )
        )
    );
    api.getCheckoutStatus.mockResolvedValue({
      success: true,
      data: { status: 'paid', licenseKey: 'LIC-1' },
    });

    const { result } = renderHook(() =>
      usePurchasePlugin('p', 'P', { pollIntervalMs: 0 })
    );
    await act(async () => {
      // Fire twice without awaiting the first.
      const a = result.current.handlePurchase();
      const b = result.current.handlePurchase();
      await Promise.all([a, b]);
    });
    await waitFor(() => expect(api.createCheckout).toHaveBeenCalledTimes(1));
  });
});
