/**
 * @file computed.test.ts
 * @description Tests for the derived tasks selectors. The array/object
 * returning hooks must keep a stable snapshot between unrelated renders —
 * an unstable zustand v5 selector loops forever inside
 * `useSyncExternalStore`.
 */

// =================================================================================================
// Imports
// =================================================================================================

// --- Core-related Libraries ---
import { act, renderHook } from '@testing-library/react';

// --- Third-party Libraries ---
import { beforeEach, describe, expect, it, vi } from 'vitest';

// =================================================================================================
// Module mocks (must be hoisted ABOVE imports of code-under-test)
// =================================================================================================

vi.mock('@/shared/supabase', () => ({
  supabase: new Proxy(
    {},
    {
      get() {
        throw new Error(
          '@/shared/supabase was accessed in a unit test — mock it explicitly.'
        );
      },
    }
  ),
}));

// --- Relative Imports (after vi.mock) ---
import {
  useTaskCountByStatus,
  useTasksByStatus,
  useTaskTotal,
} from '../../selectors/computed';
import { tasksStore } from '../../store/tasksStore';

import type { Task } from '../../types';

// =================================================================================================
// Fixtures
// =================================================================================================

function task(id: string, status: Task['status']): Task {
  return {
    id,
    title: `Task ${id}`,
    description: '',
    status,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

// =================================================================================================
// Tests
// =================================================================================================

describe('tasks computed selectors', () => {
  beforeEach(() => {
    tasksStore.getState().reset();
    tasksStore
      .getState()
      .setTasks([task('1', 'pending'), task('2', 'completed'), task('3', 'pending')]);
  });

  it('useTasksByStatus filters by status and keeps a stable reference', () => {
    const { result, rerender } = renderHook(() => useTasksByStatus('pending'));
    const first = result.current;
    expect(first.map((t) => t.id)).toEqual(['1', '3']);
    rerender();
    expect(result.current).toBe(first);
  });

  it('useTaskCountByStatus counts every status and keeps a stable reference', () => {
    const { result, rerender } = renderHook(() => useTaskCountByStatus());
    const first = result.current;
    expect(first).toEqual({ pending: 2, in_progress: 0, completed: 1 });
    rerender();
    expect(result.current).toBe(first);
  });

  it('useTaskTotal tracks store writes', () => {
    const { result } = renderHook(() => useTaskTotal());
    expect(result.current).toBe(3);
    act(() => {
      tasksStore.getState().setTasks([]);
    });
    expect(result.current).toBe(0);
  });
});
