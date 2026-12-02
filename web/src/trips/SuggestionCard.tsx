import type { ReactNode } from 'react'
import { SourceLinks } from './SourceLinks'
import { distanceFromRoute, type LatLng } from '../lib/corridor'
import {
  categoryInfo,
  routeDistanceLabel,
  type Suggestion,
} from '../lib/suggestions'
import { CampgroundDetails } from './CampgroundDetails'

/** What a suggested place is, shown when its marker is clicked. */
export function SuggestionCard({
  place,
  lines,
  inTrip,
  onAdd,
  onRemove,
}: {
  place: Suggestion
  /** Route lines, for the distance from the route. */
  lines: LatLng[][]
  /** A stop was already added from this place. */
  inTrip: boolean
  /** Owners and editors: add the place to the trip as a stop. */
  onAdd?: (place: Suggestion) => void
  /** Owners and editors: remove the stop added from the place. */
  onRemove?: (place: Suggestion) => void
}) {
  const distance = routeDistanceLabel(
    distanceFromRoute([place.lat, place.lng], lines),
  )
  return (
    <article className="suggestion-card" aria-label={place.name}>
      <PlaceInfo place={place} meta={distance} />
      {inTrip ? (
        onRemove ? (
          <button type="button" onClick={() => onRemove(place)}>
            Remove from trip
          </button>
        ) : (
          <p className="suggestion-in-trip">In your trip</p>
        )
      ) : (
        onAdd && (
          <button type="button" onClick={() => onAdd(place)}>
            Add to trip
          </button>
        )
      )}
    </article>
  )
}

/**
 * A place's photo, name, category, details and links: the body of a
 * suggestion's card, and of a stop's when the stop was added from a place.
 */
export function PlaceInfo({
  place,
  name = place.name,
  meta,
}: {
  place: Suggestion
  /** The heading, if not the place's name (a stop's own name). */
  name?: string
  /** Shown after the category, e.g. the distance from the route. */
  meta?: ReactNode
}) {
  const { label, icon } = categoryInfo(place.category)
  const { image } = place
  return (
    <>
      {image && (
        <figure>
          <img src={image.thumbnail_url} alt="" loading="lazy" />
          <figcaption>
            <a href={image.page_url} target="_blank" rel="noreferrer">
              {[image.credit ?? 'Photo', image.license]
                .filter(Boolean)
                .join(' · ')}
            </a>
            {' / Wikimedia Commons'}
          </figcaption>
        </figure>
      )}
      <h3>{name}</h3>
      <p className="suggestion-meta">
        <span aria-hidden="true">{icon}</span> {label}
        {meta && <> · {meta}</>}
      </p>
      {place.kind === 'campground' && <CampgroundDetails place={place} />}
      <SourceLinks place={place} />
    </>
  )
}
