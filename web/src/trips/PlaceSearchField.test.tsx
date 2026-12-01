// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Place } from '../lib/geocode'
import { PlaceSearchField } from './PlaceSearchField'

const search = vi.hoisted(() =>
  vi.fn<
    (q: string, focus: unknown, tiles: readonly string[]) => Promise<Place[]>
  >(),
)
vi.mock('../lib/placeSearch', () => ({ searchStopPlaces: search }))

const suggested: Place = {
  name: 'Corn Palace',
  address: '',
  lat: 43.714,
  lng: -98.03,
  placeId: 7,
  detail: '🏛️ Suggested · Attraction',
}
const town: Place = { name: 'Cornwall', address: 'PA, USA', lat: 40, lng: -76 }

beforeEach(() => {
  search.mockReset()
  search.mockResolvedValue([suggested, town])
})
afterEach(cleanup)

function renderField(suggestionTiles?: string) {
  const onPick = vi.fn()
  render(
    <PlaceSearchField
      id="place"
      place={null}
      focus={{ lat: 43, lng: -98 }}
      suggestionTiles={suggestionTiles}
      onPick={onPick}
    />,
  )
  fireEvent.change(screen.getByRole('searchbox', { name: 'Place' }), {
    target: { value: 'corn' },
  })
  return { onPick }
}

describe('PlaceSearchField', () => {
  it('lists suggested places first, saying what they are', async () => {
    renderField('43.5_-98.5 43.5_-98.0')
    const list = await screen.findByRole('list', { name: 'Search results' })
    const buttons = within(list).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Corn Palace🏛️ Suggested · Attraction',
      'CornwallPA, USA',
    ])
    expect(search).toHaveBeenCalledWith('corn', { lat: 43, lng: -98 }, [
      '43.5_-98.5',
      '43.5_-98.0',
    ])
  })

  it('searches no suggestions without tiles', async () => {
    renderField()
    await screen.findByRole('list', { name: 'Search results' })
    expect(search).toHaveBeenCalledWith('corn', { lat: 43, lng: -98 }, [])
  })

  it('picks a suggested place', async () => {
    const { onPick } = renderField('t')
    fireEvent.click(await screen.findByRole('button', { name: /Corn Palace/ }))
    expect(onPick).toHaveBeenCalledWith(suggested)
  })
})
