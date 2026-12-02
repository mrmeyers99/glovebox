// A trip stop's card, shown when its marker is clicked on the map. A stop
// added from a suggested place shows what its card showed (photo, links,
// amenities); any other stop just its name and address.

import type { Stop } from '../lib/database.types'
import { PlaceInfo } from './SuggestionCard'
import type { PlaceDetails } from './usePlaceDetails'

export function StopCard({
  stop,
  where,
  details,
  openLabel,
  onOpen,
  onRemove,
}: {
  stop: Pick<Stop, 'name' | 'address'>
  /** Where it is in the trip, e.g. 'Day 2, stop 3'. */
  where: string
  /** The place it was added from, if any. */
  details: PlaceDetails
  /** The label of the button that opens the stop's details. */
  openLabel: string
  onOpen: () => void
  /** Owners and editors, for a waypoint: remove it from the trip. */
  onRemove?: () => void
}) {
  return (
    <article className="suggestion-card stop-card" aria-label={stop.name}>
      {details.place ? (
        <PlaceInfo place={details.place} name={stop.name} meta={where} />
      ) : (
        <>
          <h3>{stop.name}</h3>
          <p className="suggestion-meta">{where}</p>
          {stop.address && <p>{stop.address}</p>}
          {details.loading && (
            <p className="suggestion-meta" role="status">
              Loading place details…
            </p>
          )}
        </>
      )}
      <div className="stop-card-actions">
        <button type="button" onClick={onOpen}>
          {openLabel}
        </button>
        {onRemove && (
          <button type="button" onClick={onRemove}>
            Remove from trip
          </button>
        )}
      </div>
    </article>
  )
}
