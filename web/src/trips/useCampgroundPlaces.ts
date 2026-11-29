// Which of the trip's stops were added from a campground, so the day list
// can show a day's overnight campground.

import { useEffect, useState } from 'react'
import type { Stop } from '../lib/database.types'
import { supabase } from '../lib/supabase'

/**
 * Ids of the places the trip's stops were added from that are campgrounds,
 * read from the places cache (any signed-in user can read it).
 */
export function useCampgroundPlaces(
  stops: readonly Pick<Stop, 'place_id'>[],
): ReadonlySet<number> {
  const key = [
    ...new Set(stops.flatMap((s) => (s.place_id === null ? [] : [s.place_id]))),
  ]
    .sort((a, b) => a - b)
    .join(',')
  const [found, setFound] = useState<{ key: string; ids: Set<number> }>({
    key: '',
    ids: new Set(),
  })
  useEffect(() => {
    if (key === '') return
    let cancelled = false
    supabase
      .from('places')
      .select('id')
      .in('id', key.split(',').map(Number))
      .eq('kind', 'campground')
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) {
          console.error('Could not look up campgrounds', error)
          return
        }
        setFound({ key, ids: new Set(data.map((row) => Number(row.id))) })
      })
    return () => {
      cancelled = true
    }
  }, [key])
  return key === '' ? NONE : found.ids
}

const NONE: ReadonlySet<number> = new Set()
