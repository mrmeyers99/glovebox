import type { Suggestion } from '../lib/suggestions'

/**
 * Where a suggestion's data comes from: Wikipedia, OpenStreetMap and, for a
 * federal campground, Recreation.gov (unless CampgroundDetails already links
 * there to book).
 */
export function SourceLinks({ place }: { place: Suggestion }) {
  const ridbUrl = place.amenities?.reservation_url ? null : place.ridb_url
  if (!place.wikipedia_url && !place.osm_url && !ridbUrl) return null
  return (
    <p className="suggestion-links">
      {place.wikipedia_url && (
        <a href={place.wikipedia_url} target="_blank" rel="noreferrer">
          Wikipedia
        </a>
      )}
      {place.osm_url && (
        <a href={place.osm_url} target="_blank" rel="noreferrer">
          OpenStreetMap
        </a>
      )}
      {ridbUrl && (
        <a href={ridbUrl} target="_blank" rel="noreferrer">
          Recreation.gov
        </a>
      )}
    </p>
  )
}
