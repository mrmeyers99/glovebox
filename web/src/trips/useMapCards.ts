// Which card is open on the trip map: a stop's or a suggested place's, one
// at a time.

import { useCallback, useState } from 'react'
import type { Stop } from '../lib/database.types'
import type { Suggestion } from '../lib/suggestions'
import type { StopMarker } from './mapView'
import { stopForPlace } from './suggestionStop'

type OpenCard =
  { type: 'stop'; id: string } | { type: 'suggestion'; id: number } | null

export function useMapCards<S extends Pick<Stop, 'id' | 'kind' | 'place_id'>>({
  stops,
  markers,
  selectedId,
  onSelectStop,
  onRemoveStop,
}: {
  stops: readonly S[]
  markers: readonly StopMarker[]
  /** The selected stop, in the day list or on the map. */
  selectedId: string | null
  onSelectStop: (stopId: string) => void
  /** Owners and editors: remove a waypoint (asks first). */
  onRemoveStop?: (stopId: string) => void
}) {
  const [open, setOpen] = useState<OpenCard>(null)
  const openSuggestion = useCallback(
    (id: number | null) =>
      setOpen(id === null ? null : { type: 'suggestion', id }),
    [],
  )
  // Clicking a stop's marker selects it too, so the day list follows.
  const openStop = useCallback(
    (stopId: string) => {
      onSelectStop(stopId)
      setOpen({ type: 'stop', id: stopId })
    },
    [onSelectStop],
  )
  const close = useCallback(() => setOpen(null), [])

  // A stop's card shows while its marker does and it stays selected (picking
  // another stop in the day list hides it).
  const stop =
    open?.type === 'stop' && open.id === selectedId
      ? stops.find((s) => s.id === open.id)
      : undefined
  const marker = stop && markers.find((m) => m.stopId === stop.id)

  // "Remove from trip" on a suggestion already in the trip removes its stop;
  // a start or end can't be removed, so its card opens instead.
  const removeSuggestion =
    onRemoveStop &&
    ((place: Suggestion) => {
      const fromPlace = stopForPlace(stops, place.id)
      if (fromPlace?.kind === 'waypoint') onRemoveStop(fromPlace.id)
      else if (fromPlace) openStop(fromPlace.id)
    })

  return {
    /** The suggested place whose card is open. */
    suggestionId: open?.type === 'suggestion' ? open.id : null,
    openSuggestion,
    openStop,
    close,
    /** The stop whose card shows, with its marker. */
    stop: stop && marker ? { stop, marker } : null,
    removeSuggestion,
  }
}
