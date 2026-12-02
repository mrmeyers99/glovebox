// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StopMarker } from './mapView'
import { StopMarkerPin } from './StopMarkerPin'

vi.mock('react-map-gl/maplibre', () => ({
  Marker: ({
    children,
    onClick,
  }: {
    children: ReactNode
    onClick: (e: { originalEvent: { stopPropagation: () => void } }) => void
  }) => (
    <div
      // The real Marker passes the element's native click event.
      onClick={(e) =>
        onClick({
          originalEvent: { stopPropagation: () => e.stopPropagation() },
        })
      }
    >
      {children}
    </div>
  ),
}))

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

afterEach(cleanup)

describe('StopMarkerPin', () => {
  it('selects the stop on click without the map seeing the click', () => {
    const onSelect = vi.fn()
    const onMapClick = vi.fn()
    render(
      <div onClick={onMapClick}>
        <StopMarkerPin
          marker={marker()}
          name="Moab"
          selected
          onSelect={onSelect}
        />
      </div>,
    )
    const button = screen.getByRole('button', { name: 'Day 2, stop 3: Moab' })
    expect(button.textContent).toBe('3')
    expect(button.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button)
    expect(onSelect).toHaveBeenCalledWith('s1')
    expect(onMapClick).not.toHaveBeenCalled()
  })

  it('shows an icon for the start and end, and marks skipped stops', () => {
    render(
      <>
        <StopMarkerPin
          marker={marker({ kind: 'start', stopNumber: null })}
          name="Home"
          selected={false}
          onSelect={vi.fn()}
        />
        <StopMarkerPin
          marker={marker({ kind: 'end', stopNumber: null })}
          name="Away"
          selected={false}
          onSelect={vi.fn()}
        />
        <StopMarkerPin
          marker={marker({ skipped: true, stopNumber: null })}
          name="Diner"
          selected={false}
          onSelect={vi.fn()}
        />
      </>,
    )
    const start = screen.getByRole('button', { name: 'Day 2: Home (start)' })
    expect(start.querySelector('svg')).toBeTruthy()
    expect(start.dataset.kind).toBe('start')
    const end = screen.getByRole('button', { name: 'Day 2: Away (end)' })
    expect(end.querySelector('svg')).toBeTruthy()
    const skipped = screen.getByRole('button', {
      name: 'Day 2: Diner (skipped)',
    })
    expect(skipped.dataset.skipped).toBe('true')
    expect(skipped.textContent).toBe('')
  })
})
