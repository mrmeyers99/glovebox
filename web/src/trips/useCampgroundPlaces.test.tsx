// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCampgroundPlaces } from './useCampgroundPlaces'

const mocks = vi.hoisted(() => ({ lookup: vi.fn() }))

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        in: (_: string, ids: number[]) => ({
          eq: (column: string, value: string) =>
            mocks.lookup(table, ids, column, value),
        }),
      }),
    }),
  },
}))

beforeEach(() => {
  mocks.lookup.mockReset()
  mocks.lookup.mockResolvedValue({ data: [], error: null })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('useCampgroundPlaces', () => {
  it('looks up which places are campgrounds', async () => {
    mocks.lookup.mockResolvedValue({ data: [{ id: 7 }], error: null })
    const { result } = renderHook(() =>
      useCampgroundPlaces([
        { place_id: 9 },
        { place_id: 7 },
        { place_id: null },
      ]),
    )
    await waitFor(() => expect(result.current).toEqual(new Set([7])))
    expect(mocks.lookup).toHaveBeenCalledWith(
      'places',
      [7, 9],
      'kind',
      'campground',
    )
  })

  it('asks nothing without places, and survives errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const none = renderHook(() => useCampgroundPlaces([{ place_id: null }]))
    expect(none.result.current.size).toBe(0)
    expect(mocks.lookup).not.toHaveBeenCalled()
    mocks.lookup.mockResolvedValue({ data: null, error: { message: 'x' } })
    const { result } = renderHook(() => useCampgroundPlaces([{ place_id: 1 }]))
    await waitFor(() => expect(console.error).toHaveBeenCalled())
    expect(result.current.size).toBe(0)
  })

  it('ignores an answer that comes after unmounting', async () => {
    let resolve: (value: unknown) => void = () => {}
    mocks.lookup.mockReturnValue(new Promise((r) => (resolve = r)))
    const { unmount } = renderHook(() => useCampgroundPlaces([{ place_id: 1 }]))
    unmount()
    await act(async () => resolve({ data: [{ id: 1 }], error: null }))
  })
})
