// Merging RIDB's federal campgrounds with OSM's (issue #68). Many are mapped
// in both: one place is kept, OSM's, with RIDB's details copied across
// (reservations, site count, reservation link, photo). RIDB campgrounds OSM
// lacks are added as places of their own (source 'ridb').
//
// Pure logic, no I/O.
import {
  type CampgroundAmenities,
  distanceM,
  normalizeName,
} from '../_shared/places/mod.ts'
import { SAME_CAMPGROUND_RADIUS_M } from './campgrounds.ts'
import type { RidbCampground } from './ridb.ts'
import type { StoredPlace } from './store.ts'

/** A RIDB and an OSM campground with similar names this close are the same. */
export const RIDB_MATCH_RADIUS_M = 500

/** Words that say "campground" rather than which one. */
const GENERIC = new Set([
  'area',
  'camp',
  'campground',
  'campgrounds',
  'camping',
  'campsite',
  'campsites',
  'cg',
  'primitive',
  'rec',
  'recreation',
  'recreational',
  'site',
  'sites',
])

/**
 * The words that name a campground: "COTTONWOOD (NE)" and "Cottonwood
 * Campground" are both ['cottonwood']. Bracketed notes and generic words
 * (campground, recreation area...) are dropped.
 */
export function nameWords(name: string): string[] {
  return normalizeName(name.replace(/\([^)]*\)/g, ' '))
    .split(' ')
    .filter((word) => word && !GENERIC.has(word))
}

/**
 * Whether two campground names are the same name: their words overlap by at
 * least half (Jaccard), or one's words are all in the other's.
 */
export function similarNames(a: string, b: string): boolean {
  const left = new Set(nameWords(a))
  const right = new Set(nameWords(b))
  if (left.size === 0 || right.size === 0) return left.size === right.size
  const shared = [...left].filter((word) => right.has(word)).length
  const union = new Set([...left, ...right]).size
  return shared / union >= 0.5 || shared === Math.min(left.size, right.size)
}

/** RIDB's details win for what it knows best; for the rest OSM's do. */
const RIDB_FIRST = ['reservation', 'reservation_url', 'capacity'] as const

/** OSM amenities with RIDB's filled in (see RIDB_FIRST). */
export function mergeAmenities(
  osm: CampgroundAmenities,
  ridb: Partial<CampgroundAmenities>,
): CampgroundAmenities {
  const merged = { ...osm } as Record<string, unknown>
  for (const [key, value] of Object.entries(ridb)) {
    if (value === null || value === undefined) continue
    const ridbFirst = (RIDB_FIRST as readonly string[]).includes(key)
    if (ridbFirst || merged[key] === null || merged[key] === undefined) {
      merged[key] = value
    }
  }
  return merged as unknown as CampgroundAmenities
}

export interface RidbMergeResult {
  places: StoredPlace[]
  /** RIDB campgrounds merged into an OSM one. */
  matched: number
  /** RIDB campgrounds added as places of their own. */
  added: number
}

/**
 * Merges the tile's RIDB campgrounds into its OSM places. A RIDB campground
 * is the same as an OSM campground with a similar name within
 * RIDB_MATCH_RADIUS_M, or an unnamed one (`unnamedIds`, named by
 * finishCampgrounds) within SAME_CAMPGROUND_RADIUS_M, which then takes
 * RIDB's name. Each pairs with at most one, closest pairs first. An added
 * RIDB campground's parent is `parentOf` its position (its park's OSM id).
 */
export function mergeRidb(
  osm: readonly StoredPlace[],
  unnamedIds: ReadonlySet<string>,
  ridb: readonly RidbCampground[],
  parentOf: (point: { lat: number; lng: number }) => string | null,
  emptyAmenities: CampgroundAmenities,
): RidbMergeResult {
  const pairs: { r: number; o: number; m: number }[] = []
  ridb.forEach((campground, r) => {
    osm.forEach((place, o) => {
      if (place.kind !== 'campground') return
      const m = distanceM(campground, place)
      const unnamed = unnamedIds.has(place.source_id)
      if (
        unnamed
          ? m <= SAME_CAMPGROUND_RADIUS_M
          : m <= RIDB_MATCH_RADIUS_M &&
            similarNames(campground.name, place.name)
      ) {
        pairs.push({ r, o, m })
      }
    })
  })
  pairs.sort((a, b) => a.m - b.m)
  const osmFor = new Map<number, number>()
  const taken = new Set<number>()
  for (const { r, o } of pairs) {
    if (osmFor.has(r) || taken.has(o)) continue
    osmFor.set(r, o)
    taken.add(o)
  }

  const places = [...osm]
  for (const [r, o] of osmFor) {
    const campground = ridb[r]
    const place = places[o]
    const own = place.tags.amenities as CampgroundAmenities | undefined
    places[o] = {
      ...place,
      name: unnamedIds.has(place.source_id) ? campground.name : place.name,
      tags: {
        ...place.tags,
        amenities: mergeAmenities(own ?? emptyAmenities, campground.amenities),
        ridb: campground.details,
      },
    }
  }
  const added = ridb.filter((_, r) => !osmFor.has(r))
  for (const campground of added) {
    places.push({
      source: 'ridb',
      source_id: campground.id,
      name: campground.name,
      kind: 'campground',
      category: 'tourism=camp_site',
      lat: campground.lat,
      lng: campground.lng,
      wikidata: null,
      tags: {
        amenities: mergeAmenities(emptyAmenities, campground.amenities),
        ridb: campground.details,
      },
      parent_source_id: parentOf(campground),
    })
  }
  return { places, matched: osmFor.size, added: added.length }
}
