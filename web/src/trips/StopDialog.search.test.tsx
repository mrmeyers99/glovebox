// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import type { Day, Stop } from '../lib/database.types'
import type { Place } from '../lib/geocode'
import { StopDialog, type StopDialogMode } from './StopDialog'

const mocks = vi.hoisted(() => ({
  inserted: [] as Record<string, unknown>[],
  updated: [] as Record<string, unknown>[],
  lookup: vi.fn<(point: unknown) => Promise<Place | null>>(),
}))

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        mocks.inserted.push(row)
        return {
          select: () => ({
            single: () =>
              Promise.resolve({ data: { id: 'new', ...row }, error: null }),
          }),
        }
      },
      update: (row: Record<string, unknown>) => {
        mocks.updated.push(row)
        return {
          eq: () => ({
            select: () => ({
              single: () =>
                Promise.resolve({ data: { id: 's1', ...row }, error: null }),
            }),
          }),
        }
      },
    }),
  },
}))

vi.mock('../lib/geocode', () => ({
  reverseGeocode: (point: unknown) => mocks.lookup(point),
}))

const suggested: Place = {
  name: 'Corn Palace',
  address: '',
  lat: 43.714,
  lng: -98.03,
  placeId: 7,
  detail: '🏛️ Suggested · Attraction',
}
const elsewhere: Place = {
  name: 'Elsewhere',
  address: 'Main St',
  lat: 5,
  lng: 5,
}

// Search is tested on its own; here it only needs to pick a place.
vi.mock('./PlaceSearchField', () => ({
  PlaceSearchField: ({
    place,
    suggestionTiles,
    onPick,
  }: {
    place: Place | null
    suggestionTiles?: string
    onPick: (place: Place) => void
  }) => (
    <div>
      <output aria-label="Place">
        {place ? `${place.name} | ${place.address}` : ''}
      </output>
      <output aria-label="Tiles">{suggestionTiles}</output>
      <button type="button" onClick={() => onPick(suggested)}>
        Pick suggested
      </button>
      <button type="button" onClick={() => onPick(elsewhere)}>
        Pick elsewhere
      </button>
    </div>
  ),
}))

beforeAll(() => {
  // jsdom doesn't open modal dialogs.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
})
beforeEach(() => {
  mocks.inserted = []
  mocks.updated = []
  mocks.lookup.mockReset()
  mocks.lookup.mockResolvedValue({
    name: 'Somewhere',
    address: '604 N Main St',
    lat: 0,
    lng: 0,
  })
})
afterEach(cleanup)

const days = [{ id: 'd1', position: 'a0' } as Day]

const saved: Stop = {
  id: 's1',
  trip_id: 't1',
  day_id: 'd1',
  position: 'a0',
  kind: 'waypoint',
  name: 'Diner',
  // In tile 10.0_20.0.
  lat: 10.2,
  lng: 20.2,
  address: null,
  notes: null,
  cost_amount: null,
  cost_category: null,
  arrival_time: null,
  stay_minutes: null,
  skipped: false,
  place_id: 3,
  updated_by: null,
  created_at: '',
  updated_at: '',
}

const addToDay: StopDialogMode = { type: 'add', dayId: 'd1', dayNumber: 1 }

function renderDialog(
  mode: StopDialogMode,
  suggestionTiles: ReadonlySet<string> | null = new Set(['43.5_-98.5']),
  stops: Stop[] = [],
) {
  const onClose = vi.fn()
  render(
    <StopDialog
      tripId="t1"
      mode={mode}
      canEdit
      days={days}
      stops={stops}
      suggestionTiles={suggestionTiles ?? undefined}
      dispatch={vi.fn()}
      onClose={onClose}
    />,
  )
  return { onClose }
}

const place = () => screen.getByRole('status', { name: 'Place' }).textContent
const tiles = () => screen.getByRole('status', { name: 'Tiles' }).textContent

describe('StopDialog, picking a suggested place from search', () => {
  it('searches the corridor’s suggestions', () => {
    renderDialog(addToDay)
    expect(tiles()).toBe('43.5_-98.5')
  })

  it('also searches around where the search is biased', () => {
    renderDialog(
      { type: 'edit', stop: saved, dayNumber: 1 },
      new Set(['43.5_-98.5']),
    )
    const keys = tiles()!.split(' ')
    expect(keys).toContain('43.5_-98.5')
    expect(keys).toContain('10.0_20.0')
  })

  it('searches no suggestions when not given any', () => {
    renderDialog(addToDay, null)
    expect(tiles()).toBe('')
  })

  it('links the stop to the place and looks up its address', async () => {
    const { onClose } = renderDialog(addToDay)
    fireEvent.click(screen.getByRole('button', { name: 'Pick suggested' }))
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty(
      'value',
      'Corn Palace',
    )
    await waitFor(() => expect(place()).toBe('Corn Palace | 604 N Main St'))
    expect(mocks.lookup).toHaveBeenCalledWith({ lat: 43.714, lng: -98.03 })

    fireEvent.click(screen.getByRole('button', { name: 'Add stop' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mocks.inserted[0]).toMatchObject({
      name: 'Corn Palace',
      address: '604 N Main St',
      lat: 43.714,
      lng: -98.03,
      place_id: 7,
    })
  })

  it('saves it without an address if the lookup finds none or fails', async () => {
    mocks.lookup.mockResolvedValueOnce(null)
    renderDialog(addToDay)
    fireEvent.click(screen.getByRole('button', { name: 'Pick suggested' }))
    await waitFor(() => expect(mocks.lookup).toHaveBeenCalled())
    expect(place()).toBe('Corn Palace | ')

    cleanup()
    mocks.lookup.mockRejectedValueOnce(new Error('offline'))
    const { onClose } = renderDialog(addToDay)
    fireEvent.click(screen.getByRole('button', { name: 'Pick suggested' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add stop' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mocks.inserted[0]).toMatchObject({ address: null, place_id: 7 })
  })

  it("doesn't let a late lookup replace a place picked after it", async () => {
    let resolve: (found: Place) => void = () => {}
    mocks.lookup.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    renderDialog(addToDay)
    fireEvent.click(screen.getByRole('button', { name: 'Pick suggested' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pick elsewhere' }))
    resolve({ name: 'Somewhere', address: '604 N Main St', lat: 0, lng: 0 })
    await waitFor(() => expect(mocks.lookup).toHaveBeenCalled())
    await Promise.resolve()
    expect(place()).toBe('Elsewhere | Main St')
  })

  it('leaves a stop from the geocoder unlinked', async () => {
    const { onClose } = renderDialog(addToDay)
    fireEvent.click(screen.getByRole('button', { name: 'Pick elsewhere' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add stop' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mocks.inserted[0]).not.toHaveProperty('place_id')
    expect(mocks.lookup).not.toHaveBeenCalled()
  })
})

describe('StopDialog, changing a saved stop’s place', () => {
  const edit: StopDialogMode = { type: 'edit', stop: saved, dayNumber: 1 }

  it('links it to a suggested place picked', async () => {
    const { onClose } = renderDialog(edit, null, [saved])
    fireEvent.click(screen.getByRole('button', { name: 'Pick suggested' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mocks.updated[0]).toMatchObject({ lat: 43.714, place_id: 7 })
  })

  it('unlinks it when a geocoder place is picked', async () => {
    const { onClose } = renderDialog(edit, null, [saved])
    fireEvent.click(screen.getByRole('button', { name: 'Pick elsewhere' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mocks.updated[0]).toMatchObject({ lat: 5, place_id: null })
  })

  it('keeps the link when the place is left alone', async () => {
    const { onClose } = renderDialog(edit, null, [saved])
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), {
      target: { value: 'Pie' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mocks.updated[0]).toEqual({ notes: 'Pie' })
  })
})
