// Place search for a stop: the geocoder plus our own suggested places
// (Discovery, requirements §9), with matching suggestions listed first. The
// suggestions searched are those in the given map tiles, normally the trip's
// corridor, so they are the places the map would suggest.

import { haversineKm } from './corridor'
import { searchPlaces, type LatLng, type Place } from './geocode'
import { categoryInfo } from './suggestions'
import { supabase } from './supabase'

/** How many suggestions to list at most, ahead of the geocoder's results. */
export const MAX_SUGGESTED = 5

/** A geocoder result this close to a suggestion of the same name is that place. */
const SAME_PLACE_KM = 1

type SuggestionRow = {
  id: number
  name: string
  kind: string
  category: string
  lat: number
  lng: number
  parent_name: string | null
}

/** A suggestion row as a place to pick. */
export function suggestionPlace(row: SuggestionRow): Place {
  const { icon, label } = categoryInfo(row.category)
  return {
    name: row.name,
    // Looked up once picked; a suggestion has no address of its own.
    address: '',
    lat: row.lat,
    lng: row.lng,
    placeId: row.id,
    detail: [`${icon} Suggested`, label, row.parent_name]
      .filter(Boolean)
      .join(' · '),
  }
}

/** Suggested places in `tiles` whose name contains `q`, best match first. */
export async function searchSuggestionPlaces(
  q: string,
  tiles: readonly string[],
): Promise<Place[]> {
  if (tiles.length === 0) return []
  const { data, error } = await supabase.rpc('search_suggestion_places', {
    p_tile_keys: [...tiles],
    p_query: q,
    p_limit: MAX_SUGGESTED,
  })
  if (error) throw new Error(error.message)
  return data.map(suggestionPlace)
}

const sameName = (a: Place, b: Place) =>
  a.name.trim().toLowerCase() === b.name.trim().toLowerCase()

/**
 * Suggestions first, then the geocoder's results, leaving out any the
 * geocoder found that are one of the suggestions.
 */
export function mergePlaceResults(
  suggested: readonly Place[],
  found: readonly Place[],
): Place[] {
  const others = found.filter(
    (place) =>
      !suggested.some(
        (s) =>
          sameName(s, place) &&
          haversineKm([s.lat, s.lng], [place.lat, place.lng]) <= SAME_PLACE_KM,
      ),
  )
  return [...suggested, ...others]
}

/**
 * Places matching `q`: suggestions in `tiles` first, then the geocoder's
 * (biased toward `focus`). If one search fails, the other's results still
 * come back; it throws only when the geocoder fails and no suggestion matched.
 */
export async function searchStopPlaces(
  q: string,
  focus: LatLng | undefined,
  tiles: readonly string[],
): Promise<Place[]> {
  const [suggested, found] = await Promise.allSettled([
    searchSuggestionPlaces(q, tiles),
    searchPlaces(q, focus),
  ])
  const suggestions = suggested.status === 'fulfilled' ? suggested.value : []
  if (suggested.status === 'rejected')
    console.error('Could not search suggestions', suggested.reason)
  if (found.status === 'rejected') {
    if (suggestions.length > 0) return suggestions
    throw found.reason
  }
  return mergePlaceResults(suggestions, found.value)
}
