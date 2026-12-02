// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Stop } from '../lib/database.types'
import type { Suggestion } from '../lib/suggestions'
import type { StopMarker } from './mapView'
import { useMapCards } from './useMapCards'

const stops = [
  { id: 'a', kind: 'start', place_id: 3 },
  { id: 'b', kind: 'waypoint', place_id: 5 },
  { id: 'c', kind: 'waypoint', place_id: null },
] satisfies Pick<Stop, 'id' | 'kind' | 'place_id'>[]

const marker = (stopId: string) => ({ stopId }) as StopMarker
const markers = [marker('a'), marker('b')]

function setup(selectedId: string | null = null, removable = true) {
  const onSelectStop = vi.fn()
  const onRemoveStop = vi.fn()
  const hook = renderHook(
    ({ selected }) =>
      useMapCards({
        stops,
        markers,
        selectedId: selected,
        onSelectStop,
        onRemoveStop: removable ? onRemoveStop : undefined,
      }),
    { initialProps: { selected: selectedId } },
  )
  return { ...hook, onSelectStop, onRemoveStop }
}

describe('useMapCards', () => {
  it("opens a stop's card, selecting it, while it stays selected", () => {
    const { result, rerender, onSelectStop } = setup()
    act(() => result.current.openStop('b'))
    expect(onSelectStop).toHaveBeenCalledWith('b')
    // Not shown until the selection arrives.
    expect(result.current.stop).toBe(null)
    rerender({ selected: 'b' })
    expect(result.current.stop).toEqual({
      stop: stops[1],
      marker: markers[1],
    })
    // Another stop picked in the day list hides it.
    rerender({ selected: 'a' })
    expect(result.current.stop).toBe(null)
  })

  it('shows no card for a stop without a marker', () => {
    const { result } = setup('c')
    act(() => result.current.openStop('c'))
    expect(result.current.stop).toBe(null)
  })

  it('opens one card at a time, and closes them', () => {
    const { result } = setup('b')
    act(() => result.current.openSuggestion(9))
    expect(result.current.suggestionId).toBe(9)
    act(() => result.current.openStop('b'))
    expect(result.current.suggestionId).toBe(null)
    expect(result.current.stop?.stop.id).toBe('b')
    act(() => result.current.openSuggestion(9))
    expect(result.current.stop).toBe(null)
    act(() => result.current.openSuggestion(null))
    expect(result.current.suggestionId).toBe(null)
    act(() => result.current.openStop('b'))
    act(() => result.current.close())
    expect(result.current.stop).toBe(null)
  })

  it("removes a suggestion's waypoint, or opens a start or end", () => {
    const { result, onRemoveStop, onSelectStop } = setup('a')
    const place = (id: number) => ({ id }) as Suggestion
    act(() => result.current.removeSuggestion?.(place(5)))
    expect(onRemoveStop).toHaveBeenCalledWith('b')
    act(() => result.current.removeSuggestion?.(place(3)))
    expect(onRemoveStop).toHaveBeenCalledTimes(1)
    expect(onSelectStop).toHaveBeenCalledWith('a')
    expect(result.current.stop?.stop.id).toBe('a')
    act(() => result.current.removeSuggestion?.(place(99)))
    expect(onRemoveStop).toHaveBeenCalledTimes(1)
    expect(onSelectStop).toHaveBeenCalledTimes(1)
  })

  it('offers no removing to viewers', () => {
    expect(setup(null, false).result.current.removeSuggestion).toBeUndefined()
  })
})
