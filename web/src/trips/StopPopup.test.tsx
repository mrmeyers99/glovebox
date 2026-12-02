// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Suggestion } from '../lib/suggestions'
import { stopDescription, type StopMarker } from './mapView'
import { StopPopup } from './StopPopup'

const fetchPlaces = vi.hoisted(() => vi.fn())
vi.mock('../lib/suggestions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/suggestions')>()),
  fetchPlaces,
}))
vi.mock('../lib/supabase', () => ({ supabase: {} }))

vi.mock('react-map-gl/maplibre', () => ({
  Popup: ({
    children,
    onClose,
  }: {
    children: ReactNode
    onClose: () => void
  }) => (
    <div role="dialog">
      {children}
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}))

const corn: Suggestion = {
  id: 7,
  name: 'Corn Palace',
  kind: 'attraction',
  category: 'tourism=attraction',
  lat: 43.7,
  lng: -98.03,
  tile_key: '43.5_-98.5',
  score: 2,
  percentile: 0,
  image: {
    thumbnail_url: 'https://commons.wikimedia.org/thumb.jpg',
    marker_url: 'https://commons.wikimedia.org/marker.jpg',
    page_url: 'https://commons.wikimedia.org/wiki/File:Corn.jpg',
    credit: 'Jane Doe',
    license: 'CC BY-SA 4.0',
  },
  wikipedia_url: 'https://en.wikipedia.org/wiki/Corn_Palace',
  osm_url: 'https://www.openstreetmap.org/way/1',
  website: 'https://cornpalace.com',
}

const marker = (over: Partial<StopMarker> = {}): StopMarker => ({
  stopId: 's1',
  lat: 43.7,
  lng: -98.03,
  kind: 'waypoint',
  skipped: false,
  dayNumber: 2,
  colorIndex: 1,
  stopNumber: 3,
  ...over,
})

const stop = {
  id: 's1',
  name: 'The Corn Palace',
  address: '604 N Main St',
  place_id: 7 as number | null,
}

function renderPopup(
  props: Partial<Parameters<typeof StopPopup>[0]> = {},
): Record<'onOpen' | 'onRemove' | 'onClose', ReturnType<typeof vi.fn>> {
  const handlers = { onOpen: vi.fn(), onRemove: vi.fn(), onClose: vi.fn() }
  render(
    <StopPopup
      stop={stop}
      marker={marker()}
      canEdit
      {...handlers}
      {...props}
    />,
  )
  return handlers
}

beforeEach(() => {
  fetchPlaces.mockReset()
})
afterEach(cleanup)

describe('StopPopup', () => {
  it("shows the place's photo, links and the stop's day", async () => {
    fetchPlaces.mockResolvedValue([corn])
    renderPopup()
    expect(screen.getByRole('status').textContent).toBe(
      'Loading place details…',
    )
    expect(fetchPlaces).toHaveBeenCalledWith([7])
    await screen.findByRole('link', { name: 'Wikipedia' })
    expect(
      screen.getByRole('heading', { name: 'The Corn Palace' }),
    ).toBeTruthy()
    expect(screen.getByText(/Day 2, stop 3/)).toBeTruthy()
    expect(screen.getByText(/Attraction/)).toBeTruthy()
    expect(document.querySelector('img')?.getAttribute('src')).toBe(
      corn.image?.thumbnail_url,
    )
    expect(
      screen.getByRole('link', { name: 'OpenStreetMap' }).getAttribute('href'),
    ).toBe(corn.osm_url)
    expect(screen.queryByRole('status')).toBe(null)
  })

  it('removes the stop from the trip, closing the card', async () => {
    fetchPlaces.mockResolvedValue([corn])
    const { onRemove, onClose, onOpen } = renderPopup()
    await screen.findByRole('link', { name: 'Wikipedia' })
    fireEvent.click(screen.getByRole('button', { name: 'Remove from trip' }))
    expect(onClose).toHaveBeenCalled()
    expect(onRemove).toHaveBeenCalledWith('s1')
    expect(onOpen).not.toHaveBeenCalled()
  })

  it("opens the stop's details", () => {
    fetchPlaces.mockResolvedValue([corn])
    const { onOpen, onClose } = renderPopup()
    fireEvent.click(screen.getByRole('button', { name: 'Edit stop' }))
    expect(onClose).toHaveBeenCalled()
    expect(onOpen).toHaveBeenCalledWith('s1')
  })

  it('offers viewers details but no removing', () => {
    renderPopup({
      stop: { ...stop, place_id: null },
      canEdit: false,
      onRemove: undefined,
    })
    screen.getByRole('button', { name: 'Details' })
    expect(screen.queryByRole('button', { name: 'Remove from trip' })).toBe(
      null,
    )
  })

  it("can't remove a start or end", () => {
    renderPopup({
      stop: { ...stop, place_id: null },
      marker: marker({ kind: 'start', stopNumber: null, dayNumber: 1 }),
    })
    screen.getByText('Day 1 · Start')
    expect(screen.queryByRole('button', { name: 'Remove from trip' })).toBe(
      null,
    )
  })

  it('shows a stop without a place by name and address', () => {
    renderPopup({ stop: { ...stop, place_id: null } })
    expect(fetchPlaces).not.toHaveBeenCalled()
    screen.getByRole('heading', { name: 'The Corn Palace' })
    screen.getByText('Day 2, stop 3')
    screen.getByText('604 N Main St')
    expect(screen.queryByRole('status')).toBe(null)
    screen.getByRole('button', { name: 'Remove from trip' })
  })

  it('falls back to the plain card when the place is missing', async () => {
    fetchPlaces.mockResolvedValue([])
    renderPopup()
    await waitFor(() => expect(screen.queryByRole('status')).toBe(null))
    screen.getByText('604 N Main St')
  })

  it('falls back to the plain card when the place fails to load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchPlaces.mockImplementation(() => Promise.reject(new Error('down')))
    renderPopup()
    await waitFor(() => expect(screen.queryByRole('status')).toBe(null))
    screen.getByText('604 N Main St')
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('ignores an answer that comes after it closed', async () => {
    let resolve: (places: Suggestion[]) => void = () => {}
    fetchPlaces.mockImplementation(() => new Promise((r) => (resolve = r)))
    renderPopup()
    cleanup()
    await act(async () => resolve([corn]))

    let reject: (error: Error) => void = () => {}
    fetchPlaces.mockImplementation(() => new Promise((_, r) => (reject = r)))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderPopup()
    cleanup()
    await act(async () => reject(new Error('late')))
    expect(fetchPlaces).toHaveBeenCalledTimes(2)
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('closes from the close button', () => {
    const { onClose } = renderPopup({ stop: { ...stop, place_id: null } })
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })
})

describe('stopDescription', () => {
  it("says where the stop is and what's special about it", () => {
    expect(stopDescription(marker())).toBe('Day 2, stop 3')
    expect(
      stopDescription(marker({ kind: 'end', stopNumber: null, dayNumber: 4 })),
    ).toBe('Day 4 · End')
    expect(stopDescription(marker({ skipped: true, stopNumber: null }))).toBe(
      'Day 2 · Skipped',
    )
  })
})
