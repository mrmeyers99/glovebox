// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  amenityBadges,
  campgroundFilterKey,
  DEFAULT_CAMPGROUND_FILTER,
  feeLabel,
  isFilteringCampgrounds,
  loadCampgroundFilter,
  matchesCampgroundFilter,
  parseCampgroundFilter,
  reservationLabel,
  type CampgroundFilter,
} from './campgrounds'
import type { CampgroundAmenities } from './suggestions'

const unknown: CampgroundAmenities = {
  tents: null,
  rvs: null,
  hookups: null,
  drinking_water: null,
  dump_station: null,
  showers: null,
  toilets: null,
  fee: null,
  fee_amount: null,
  reservation: null,
  reservation_url: null,
  capacity: null,
  website: null,
  phone: null,
  operator: null,
  ownership: null,
}

describe('matchesCampgroundFilter', () => {
  const filter = (over: Partial<CampgroundFilter>) => ({
    ...DEFAULT_CAMPGROUND_FILTER,
    ...over,
  })
  const has = (over: Partial<CampgroundAmenities>) => ({ ...unknown, ...over })

  it('passes everything by default', () => {
    expect(matchesCampgroundFilter(null, DEFAULT_CAMPGROUND_FILTER)).toBe(true)
    expect(isFilteringCampgrounds(DEFAULT_CAMPGROUND_FILTER)).toBe(false)
  })

  it('drops campgrounds that say no, and keeps those that say nothing', () => {
    const tents = filter({ amenities: ['tents', 'showers'] })
    expect(isFilteringCampgrounds(tents)).toBe(true)
    expect(matchesCampgroundFilter(has({ tents: true }), tents)).toBe(true)
    expect(
      matchesCampgroundFilter(has({ tents: true, showers: false }), tents),
    ).toBe(false)
    expect(matchesCampgroundFilter(undefined, tents)).toBe(true)
  })

  it('only those that say so, when asked', () => {
    const sure = filter({ amenities: ['hookups'], confirmedOnly: true })
    expect(matchesCampgroundFilter(has({ hookups: true }), sure)).toBe(true)
    expect(matchesCampgroundFilter(has({}), sure)).toBe(false)
    expect(matchesCampgroundFilter(null, sure)).toBe(false)
  })

  it('free means no fee', () => {
    const free = filter({ free: true })
    expect(isFilteringCampgrounds(free)).toBe(true)
    expect(matchesCampgroundFilter(has({ fee: false }), free)).toBe(true)
    expect(matchesCampgroundFilter(has({ fee: true }), free)).toBe(false)
    expect(matchesCampgroundFilter(has({}), free)).toBe(true)
  })

  it('public or private', () => {
    const pub = filter({ ownership: 'public' })
    expect(isFilteringCampgrounds(pub)).toBe(true)
    expect(matchesCampgroundFilter(has({ ownership: 'public' }), pub)).toBe(
      true,
    )
    expect(matchesCampgroundFilter(has({ ownership: 'private' }), pub)).toBe(
      false,
    )
    expect(matchesCampgroundFilter(has({}), pub)).toBe(true)
    expect(isFilteringCampgrounds(filter({ confirmedOnly: true }))).toBe(true)
  })
})

describe('labels', () => {
  it('amenityBadges lists what is known, yes or no', () => {
    expect(amenityBadges(null)).toEqual([])
    expect(amenityBadges({ ...unknown, tents: true, showers: false })).toEqual([
      { key: 'tents', icon: '⛺', label: 'Tents' },
      { key: 'showers', icon: '🚿', label: 'Showers', no: true },
    ])
  })

  it('feeLabel', () => {
    expect(feeLabel(null)).toBeNull()
    expect(feeLabel(unknown)).toBeNull()
    expect(feeLabel({ ...unknown, fee: false })).toBe('Free')
    expect(feeLabel({ ...unknown, fee: true })).toBe('Fee')
    expect(feeLabel({ ...unknown, fee: true, fee_amount: '$25' })).toBe('$25')
  })

  it('reservationLabel', () => {
    const label = (reservation: string | null) =>
      reservationLabel({ ...unknown, reservation })
    expect(label('required')).toBe('Reservations required')
    expect(label('recommended')).toBe('Reservations recommended')
    expect(label('yes')).toBe('Takes reservations')
    expect(label('no')).toBe('First come, first served')
    expect(label('members_only')).toBeNull()
    expect(reservationLabel(undefined)).toBeNull()
  })
})

describe('filter saved by the old campground search', () => {
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('is kept per user', () => {
    const mine: CampgroundFilter = {
      amenities: ['rvs'],
      free: true,
      ownership: 'private',
      confirmedOnly: true,
    }
    localStorage.setItem(campgroundFilterKey('u1'), JSON.stringify(mine))
    expect(loadCampgroundFilter('u1')).toEqual(mine)
    expect(loadCampgroundFilter('u2')).toEqual(DEFAULT_CAMPGROUND_FILTER)
    expect(campgroundFilterKey(undefined)).toBe('glovebox.campgroundFilter')
  })

  it('falls back to the default for anything unusable', () => {
    expect(parseCampgroundFilter('x')).toEqual(DEFAULT_CAMPGROUND_FILTER)
    expect(
      parseCampgroundFilter({
        amenities: ['showers', 'pool', 'tents'],
        free: 'yes',
        ownership: 'state',
      }),
    ).toEqual({ ...DEFAULT_CAMPGROUND_FILTER, amenities: ['tents', 'showers'] })
    expect(parseCampgroundFilter({ amenities: 'tents' }).amenities).toEqual([])
    localStorage.setItem(campgroundFilterKey('u1'), '{')
    expect(loadCampgroundFilter('u1')).toEqual(DEFAULT_CAMPGROUND_FILTER)
  })
})
