// The details of the place a stop was added from (photo, links, amenities),
// for the stop's card on the map.

import { useEffect, useState } from 'react'
import { fetchPlaces, type Suggestion } from '../lib/suggestions'

export interface PlaceDetails {
  place: Suggestion | null
  loading: boolean
  /** The place couldn't be loaded. */
  failed: boolean
}

const NONE: PlaceDetails = { place: null, loading: false, failed: false }
const LOADING: PlaceDetails = { place: null, loading: true, failed: false }

/** Place `placeId`'s details, fetched while it's set. */
export function usePlaceDetails(placeId: number | null): PlaceDetails {
  const [found, setFound] = useState<{ id: number; details: PlaceDetails }>()
  useEffect(() => {
    if (placeId === null) return
    let cancelled = false
    fetchPlaces([placeId]).then(
      (places) => {
        if (cancelled) return
        const place = places.find((p) => p.id === placeId) ?? null
        setFound({
          id: placeId,
          details: { place, loading: false, failed: place === null },
        })
      },
      (error: unknown) => {
        if (cancelled) return
        console.error('Could not load the place', error)
        setFound({
          id: placeId,
          details: { place: null, loading: false, failed: true },
        })
      },
    )
    return () => {
      cancelled = true
    }
  }, [placeId])
  if (placeId === null) return NONE
  return found?.id === placeId ? found.details : LOADING
}
