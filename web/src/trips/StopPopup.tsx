// The card of the stop whose marker was clicked on the trip map. Part of the
// lazily loaded map chunk.

import { Popup } from 'react-map-gl/maplibre'
import type { Stop } from '../lib/database.types'
import { stopDescription, type StopMarker } from './mapView'
import { StopCard } from './StopCard'
import { usePlaceDetails } from './usePlaceDetails'

export function StopPopup({
  stop,
  marker,
  canEdit,
  onOpen,
  onRemove,
  onClose,
}: {
  stop: Pick<Stop, 'id' | 'name' | 'address' | 'place_id'>
  marker: StopMarker
  canEdit: boolean
  /** Open the stop's details (the stop dialog). */
  onOpen: (stopId: string) => void
  /** Owners and editors: remove a waypoint from the trip (asks first). */
  onRemove?: (stopId: string) => void
  onClose: () => void
}) {
  const details = usePlaceDetails(stop.place_id)
  return (
    <Popup
      longitude={marker.lng}
      latitude={marker.lat}
      anchor="bottom"
      offset={18}
      maxWidth="18rem"
      className="suggestion-popup"
      onClose={onClose}
    >
      <StopCard
        stop={stop}
        where={stopDescription(marker)}
        details={details}
        openLabel={canEdit ? 'Edit stop' : 'Details'}
        onOpen={() => {
          onClose()
          onOpen(stop.id)
        }}
        onRemove={
          onRemove && marker.kind === 'waypoint'
            ? () => {
                onClose()
                onRemove(stop.id)
              }
            : undefined
        }
      />
    </Popup>
  )
}
