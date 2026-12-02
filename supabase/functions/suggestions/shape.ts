// Turning cached places into the suggestions response. Pure logic, no I/O.
import {
  amenityCompleteness,
  type CampgroundAmenities,
  campgroundScore,
  localPercentile,
  parseAmenities,
  type PlaceKind,
  tileNeighbourhood,
  websiteFromTags,
} from '../_shared/places/mod.ts'
import type { PlaceRow, TileStatus } from './store.ts'

/** Width of the Commons thumbnail, in pixels. */
export const THUMBNAIL_WIDTH = 320

/**
 * Width of the map marker's photo, in pixels: enough for a 32 px marker on a
 * 2x screen. Commons rounds widths up to its standard thumbnail sizes (60,
 * 120, 250, 330, ...) and asking for 64 gets the 120 px file anyway, so ask
 * for that one and share it with every other viewer's cache.
 */
export const MARKER_WIDTH = 120

export type { CampgroundAmenities }

export interface PlaceImage {
  thumbnail_url: string
  /** A small copy for the map marker (MARKER_WIDTH). */
  marker_url: string
  /** The file's Commons page, where its author and licence are given in full. */
  page_url: string
  credit: string | null
  license: string | null
}

export interface Suggestion {
  id: number
  name: string
  kind: PlaceKind
  category: string
  lat: number
  lng: number
  tile_key: string
  score: number
  /**
   * Rank among the suggestions in this tile and its neighbours, from 0 (the
   * lowest) to 1 (the best around here).
   */
  percentile: number
  image: PlaceImage | null
  wikipedia_url: string | null
  osm_url: string | null
  /** A federal campground's page on Recreation.gov (from RIDB). */
  ridb_url: string | null
  /** Only for campgrounds. */
  amenities: CampgroundAmenities | null
  /** The place it is part of, such as a campground's park. */
  parent_name: string | null
  /**
   * The place's own website (http(s)): from OSM, RIDB for a campground, or
   * else its Wikidata item.
   */
  website: string | null
  /** The parent's website, the same way: a campground without one links here. */
  parent_website: string | null
}

export interface SuggestionsResponse {
  /** Best first (by percentile, then score). */
  places: Suggestion[]
  /** Tiles queued or being fetched: ask again later. */
  pending: string[]
  /**
   * Tiles the worker couldn't fetch (it retries them with back-off). Their
   * places so far, such as RIDB's campgrounds when Overpass failed, are in
   * `places`.
   */
  failed: string[]
  /**
   * Done tiles with places still waiting for a score: their scored places are
   * in `places`, and more may come. Ask again later.
   */
  scoring: string[]
}

/** Tiles whose places are needed to rank `tiles`: each one and its neighbours. */
export function rankingTiles(tiles: Iterable<string>): string[] {
  const keys = new Set<string>()
  for (const tile of tiles) {
    for (const key of tileNeighbourhood(tile)) keys.add(key)
  }
  return [...keys]
}

/**
 * Builds the response for the requested `tiles`.
 *
 * @param statuses each tile's status; a tile missing here was just queued
 * @param rows scored places in done and failed tiles: the requested tiles and
 *   their neighbours, which are only used for ranking
 * @param scoringTiles done or failed tiles that still have unscored places
 */
export function shapeSuggestions(
  tiles: readonly string[],
  statuses: ReadonlyMap<string, TileStatus>,
  rows: readonly PlaceRow[],
  scoringTiles: ReadonlySet<string> = new Set(),
): SuggestionsResponse {
  const pending: string[] = []
  const failed: string[] = []
  // Tiles whose places are suggested: done ones, and failed ones (what they
  // have so far).
  const done = new Set<string>()
  for (const tile of tiles) {
    const status = statuses.get(tile) ?? 'pending'
    if (status === 'done') done.add(tile)
    else if (status === 'failed') {
      failed.push(tile)
      done.add(tile)
    } else pending.push(tile)
  }

  // A ride inside a theme park is shown as part of the park, not on its own.
  // A suggested place hides only behind a suggested parent; a neighbouring
  // tile's place (used only for ranking) behind any parent read here.
  const suggestedIds = new Set<number>()
  const allIds = new Set<number>()
  for (const row of rows) {
    allIds.add(row.id)
    if (done.has(row.tile_key)) suggestedIds.add(row.id)
  }
  const pool = rows.filter(
    (row) =>
      row.parent_place_id == null ||
      !(done.has(row.tile_key) ? suggestedIds : allIds).has(
        row.parent_place_id,
      ),
  )
  const percentiles = localPercentile(pool, (row) => row.tile_key, {
    score: placeScore,
    neighbours: tileNeighbourhood,
  })

  const places = pool
    .map((row, i) => toSuggestion(row, percentiles[i] ?? 0))
    .filter((place) => done.has(place.tile_key))
    .sort(
      (a, b) => b.percentile - a.percentile || b.score - a.score || a.id - b.id,
    )
  const scoring = [...done].filter(
    (tile) => scoringTiles.has(tile) && statuses.get(tile) === 'done',
  )
  return { places, pending, failed, scoring }
}

/**
 * Places looked up by id, such as the ones a trip's stops came from, shaped
 * like suggestions. They aren't ranked: each one's percentile is 0.
 */
export function shapePlaces(rows: readonly PlaceRow[]): Suggestion[] {
  return rows.map((row) => toSuggestion(row, 0))
}

function toSuggestion(row: PlaceRow, percentile: number): Suggestion {
  const tags = row.tags ?? {}
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    category: row.category,
    lat: row.lat,
    lng: row.lng,
    tile_key: row.tile_key,
    score: placeScore(row),
    percentile,
    image: placeImage(row),
    wikipedia_url: wikipediaUrl(
      typeof tags.wikipedia === 'string' ? tags.wikipedia : undefined,
      row.wikidata,
    ),
    osm_url: osmUrl(row),
    ridb_url: ridbDetails(tags)?.url ?? null,
    amenities: row.kind === 'campground' ? amenities(row.category, tags) : null,
    parent_name: row.parent_name?.trim() || null,
    website: placeWebsite(row),
    parent_website:
      websiteFromTags(stringTags(row.parent_website_tags ?? {})) ??
      webUrl(row.parent_wikidata_website),
  }
}

/**
 * A place's website: from its OSM tags (a campground's stored amenities,
 * which RIDB may have filled), or else its Wikidata item's.
 */
export function placeWebsite(
  row: Pick<PlaceRow, 'kind' | 'category' | 'tags' | 'wikidata_website'>,
): string | null {
  const tags = row.tags ?? {}
  const own =
    row.kind === 'campground'
      ? amenities(row.category, tags).website
      : websiteFromTags(stringTags(tags))
  return webUrl(own) ?? webUrl(row.wikidata_website)
}

/** An http(s) link, or null. */
function webUrl(value: unknown): string | null {
  const url = typeof value === 'string' ? value.trim() : ''
  return /^https?:\/\/\S+$/i.test(url) ? url : null
}

/** The string-valued tags. */
function stringTags(tags: Readonly<Record<string, unknown>>) {
  const raw: Record<string, string> = {}
  for (const [key, value] of Object.entries(tags)) {
    if (typeof value === 'string') raw[key] = value
  }
  return raw
}

/**
 * A place's score: as stored, except a campground's, which builds on its
 * park's (campgroundScore) since campgrounds aren't famous themselves.
 */
export function placeScore(row: PlaceRow): number {
  const own = Number(row.score)
  if (row.kind !== 'campground') return own
  const completeness = amenityCompleteness(
    amenities(row.category, row.tags ?? {}),
  )
  return campgroundScore(own, row.parent_score, completeness)
}

/** A Commons file name as it appears in a URL path. */
function commonsPath(file: string): string {
  return encodeURIComponent(file.replace(/^File:/i, '').replace(/ /g, '_'))
}

/**
 * The place's photo: its Commons image (from Wikidata), or else the one
 * RIDB has for a federal campground, served from Recreation.gov's CDN and
 * linking to the campground's page there.
 */
export function placeImage(row: PlaceRow): PlaceImage | null {
  if (!row.image_file?.trim()) return ridbImage(row.tags ?? {})
  const path = commonsPath(row.image_file.trim())
  const file = `https://commons.wikimedia.org/wiki/Special:FilePath/${path}`
  return {
    thumbnail_url: `${file}?width=${THUMBNAIL_WIDTH}`,
    marker_url: `${file}?width=${MARKER_WIDTH}`,
    page_url: `https://commons.wikimedia.org/wiki/File:${path}`,
    credit: row.image_credit,
    license: row.image_license,
  }
}

/**
 * The place's Wikipedia article: from OSM's wikipedia=<lang>:<title> tag, or
 * else the English article linked from its Wikidata item (Wikidata's
 * GoToLinkedPage redirects there, or to the item if there is none).
 */
export function wikipediaUrl(
  tag: string | undefined,
  wikidata: string | null,
): string | null {
  const match = /^([a-z][a-z-]{1,11}):(.+)$/.exec(tag?.trim() ?? '')
  if (match) {
    const title = encodeURIComponent(match[2].trim().replace(/ /g, '_'))
    return `https://${match[1]}.wikipedia.org/wiki/${title.replace(/%2F/g, '/')}`
  }
  if (wikidata && /^Q\d+$/.test(wikidata)) {
    return `https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/${wikidata}`
  }
  return null
}

/** What the fill worker stored from RIDB (tags.ridb), if valid. */
export function ridbDetails(
  tags: Readonly<Record<string, unknown>>,
): { url: string; image: PlaceImage | null } | null {
  const ridb = tags.ridb
  if (typeof ridb !== 'object' || ridb === null) return null
  const { url, image } = ridb as Record<string, unknown>
  if (typeof url !== 'string' || !/^https:\/\/\S+$/.test(url)) return null
  const photo = image as Record<string, unknown> | null | undefined
  const photoUrl = typeof photo?.url === 'string' ? photo.url : ''
  const text = (value: unknown) =>
    typeof value === 'string' && value.trim() ? value.trim() : null
  return {
    url,
    image: /^https:\/\/\S+$/.test(photoUrl)
      ? {
          thumbnail_url: photoUrl,
          marker_url: photoUrl,
          page_url: url,
          credit: text(photo?.credit),
          license: null,
        }
      : null,
  }
}

function ridbImage(tags: Readonly<Record<string, unknown>>): PlaceImage | null {
  return ridbDetails(tags)?.image ?? null
}

export function osmUrl(row: Pick<PlaceRow, 'source' | 'source_id'>) {
  if (row.source !== 'osm') return null
  if (!/^(node|way|relation)\/\d+$/.test(row.source_id)) return null
  return `https://www.openstreetmap.org/${row.source_id}`
}

/**
 * A campground's amenities: those the fill worker stored (tags.amenities),
 * or else read from its raw tags (places stored before it did).
 */
export function amenities(
  category: string,
  tags: Readonly<Record<string, unknown>>,
): CampgroundAmenities {
  const stored = tags.amenities
  if (typeof stored === 'object' && stored !== null && !Array.isArray(stored)) {
    return { ...parseAmenities(category, {}), ...stored }
  }
  return parseAmenities(category, stringTags(tags))
}
