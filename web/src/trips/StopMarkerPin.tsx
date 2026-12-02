// A trip stop's marker on the map: a number for a waypoint, an icon for the
// trip's start and end, in its day's colour. Part of the lazily loaded map
// chunk.

import { memo } from 'react'
import type { CSSProperties } from 'react'
import { Marker } from 'react-map-gl/maplibre'
import { dayColor, markerLabel, type StopMarker } from './mapView'

export const StopMarkerPin = memo(function StopMarkerPin({
  marker,
  name,
  selected,
  onSelect,
}: {
  marker: StopMarker
  name: string
  selected: boolean
  onSelect: (stopId: string) => void
}) {
  const label = markerLabel(marker, name)
  return (
    <Marker
      longitude={marker.lng}
      latitude={marker.lat}
      // Above suggestions (see index.css); the selected one above its neighbours.
      className="stop-marker-anchor"
      style={selected ? { zIndex: 3 } : undefined}
      onClick={(e) => {
        // Don't let the map's click close the card this opens.
        e.originalEvent.stopPropagation()
        onSelect(marker.stopId)
      }}
    >
      {/* TODO(#15): open StopMenu on right-click / long-press once it's merged.
          Mouse clicks and Enter/Space both reach the Marker's click handler. */}
      <button
        type="button"
        className="stop-marker"
        data-kind={marker.kind}
        data-skipped={marker.skipped || undefined}
        aria-pressed={selected}
        aria-label={label}
        title={label}
        style={
          { '--marker-color': dayColor(marker.dayNumber) } as CSSProperties
        }
      >
        <MarkerContent marker={marker} />
      </button>
    </Marker>
  )
})

function MarkerContent({ marker }: { marker: StopMarker }) {
  if (marker.kind === 'start') {
    // Play triangle: where the trip begins.
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M5 3.5v9l7.5-4.5z" fill="currentColor" />
      </svg>
    )
  }
  if (marker.kind === 'end') {
    // Flag: where the trip ends.
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M4 2.5v11.5M4 3h8l-2 3 2 3H4"
          fill="currentColor"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  return <span aria-hidden="true">{marker.stopNumber ?? ''}</span>
}
