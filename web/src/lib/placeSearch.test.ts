import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Place } from './geocode'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  searchPlaces: vi.fn(),
}))
vi.mock('./supabase', () => ({ supabase: { rpc: mocks.rpc } }))
vi.mock('./geocode', () => ({ searchPlaces: mocks.searchPlaces }))

const {
  mergePlaceResults,
  searchStopPlaces,
  searchSuggestionPlaces,
  suggestionPlace,
} = await import('./placeSearch')

const row = {
  id: 7,
  name: 'Devils Fork Campground',
  kind: 'campground',
  category: 'tourism=camp_site',
  lat: 34.95,
  lng: -82.95,
  parent_name: 'Devils Fork State Park',
}

const campground: Place = {
  name: 'Devils Fork Campground',
  address: '',
  lat: 34.95,
  lng: -82.95,
  placeId: 7,
  detail: '⛺ Suggested · Campground · Devils Fork State Park',
}

const town: Place = {
  name: 'Salem',
  address: 'SC, USA',
  lat: 34.89,
  lng: -82.97,
}

beforeEach(() => {
  mocks.rpc.mockReset()
  mocks.searchPlaces.mockReset()
})
afterEach(() => vi.restoreAllMocks())

describe('suggestionPlace', () => {
  it('describes the place, with its park', () => {
    expect(suggestionPlace(row)).toEqual(campground)
  })

  it('leaves out a missing park', () => {
    expect(
      suggestionPlace({
        ...row,
        category: 'tourism=museum',
        parent_name: null,
      }).detail,
    ).toBe('🏛️ Suggested · Museum')
  })
})

describe('searchSuggestionPlaces', () => {
  it('searches the tiles for the query', async () => {
    mocks.rpc.mockResolvedValue({ data: [row], error: null })
    expect(await searchSuggestionPlaces('devils', ['34.5_-83.0'])).toEqual([
      campground,
    ])
    expect(mocks.rpc).toHaveBeenCalledWith('search_suggestion_places', {
      p_tile_keys: ['34.5_-83.0'],
      p_query: 'devils',
      p_limit: 5,
    })
  })

  it("doesn't ask without tiles", async () => {
    expect(await searchSuggestionPlaces('devils', [])).toEqual([])
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('throws the error', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'denied' } })
    await expect(searchSuggestionPlaces('devils', ['t'])).rejects.toThrow(
      'denied',
    )
  })
})

describe('mergePlaceResults', () => {
  it('lists suggestions first', () => {
    expect(mergePlaceResults([campground], [town])).toEqual([campground, town])
  })

  it('leaves out a geocoder result that is a suggestion', () => {
    const same = {
      ...town,
      name: 'devils fork campground ',
      lat: 34.951,
      lng: -82.95,
    }
    expect(mergePlaceResults([campground], [same, town])).toEqual([
      campground,
      town,
    ])
  })

  it('keeps a place of the same name further away', () => {
    const other = { ...town, name: 'Devils Fork Campground', lat: 35.2 }
    expect(mergePlaceResults([campground], [other])).toEqual([
      campground,
      other,
    ])
  })
})

describe('searchStopPlaces', () => {
  const focus = { lat: 34.9, lng: -82.9 }

  it('searches both, suggestions first', async () => {
    mocks.rpc.mockResolvedValue({ data: [row], error: null })
    mocks.searchPlaces.mockResolvedValue([town])
    expect(await searchStopPlaces('devils', focus, ['t'])).toEqual([
      campground,
      town,
    ])
    expect(mocks.searchPlaces).toHaveBeenCalledWith('devils', focus)
  })

  it('still lists the geocoder’s places if suggestions fail', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'denied' } })
    mocks.searchPlaces.mockResolvedValue([town])
    expect(await searchStopPlaces('salem', focus, ['t'])).toEqual([town])
    expect(log).toHaveBeenCalled()
  })

  it('still lists suggestions if the geocoder fails', async () => {
    mocks.rpc.mockResolvedValue({ data: [row], error: null })
    mocks.searchPlaces.mockRejectedValue(new Error('busy'))
    expect(await searchStopPlaces('devils', focus, ['t'])).toEqual([campground])
  })

  it('throws the geocoder’s error when no suggestion matched', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null })
    mocks.searchPlaces.mockRejectedValue(new Error('busy'))
    await expect(searchStopPlaces('devils', focus, ['t'])).rejects.toThrow(
      'busy',
    )
  })
})
