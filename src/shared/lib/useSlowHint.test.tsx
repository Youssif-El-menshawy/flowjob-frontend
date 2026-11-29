import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSlowHint } from './hooks';

afterEach(() => vi.useRealTimers());

it('turns on only after the work has been running for a while, and resets when it ends', () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook(({ on }) => useSlowHint(on, 4000), { initialProps: { on: true } });
  expect(result.current).toBe(false);
  act(() => vi.advanceTimersByTime(4000));
  expect(result.current).toBe(true);
  rerender({ on: false });
  expect(result.current).toBe(false);
});
