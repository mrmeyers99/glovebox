// Federal campgrounds from Recreation.gov's RIDB API (issue #68): Corps of
// Engineers, Forest Service, BLM and National Park Service campgrounds, with
// site counts, amenities, photos and reservation links that OSM often lacks.
//
// For a tile: one search for the facilities around its centre (RIDB searches
// by radius, not by box), then each campground's campsites, whose attributes
// and permitted equipment say what it offers. The API key is the function
// secret RIDB_API_KEY. RIDB data is public (see docs/requirements.md §9).
import type { CampgroundAmenities } from '../_shared/places/mod.ts'
import { inTile, TILE_DEG, type TileBounds } from './tiles.ts'

export const RIDB_API = 'https://ridb.recreation.gov/api/v1'
/** RIDB's page size (its maximum is 50). */
export const PAGE_LIMIT = 50
/** At most this many pages of a campground's campsites are read. */
export const MAX_SITE_PAGES = 6
/** At most this many pages of a tile's facilities are read. */
export const MAX_FACILITY_PAGES = 4
/** A 429 is retried once after its Retry-After, if that is at most this long. */
export const MAX_RETRY_AFTER_MS = 10_000

const KM_PER_DEG = 111.32
const KM_PER_MILE = 1.609344

/** Raw RIDB facility fields we read (GET /facilities?full=true). */
export interface RidbFacility {
  FacilityID: string
  FacilityName?: string
  FacilityTypeDescription?: string
  FacilityLatitude?: number | string | null
  FacilityLongitude?: number | string | null
  FacilityPhone?: string
  FacilityReservationURL?: string
  FacilityUseFeeDescription?: string
  Reservable?: boolean
  Enabled?: boolean
  LINK?: { LinkType?: string; URL?: string }[]
  MEDIA?: RidbMedia[]
  ORGANIZATION?: { OrgName?: string }[]
}

export interface RidbMedia {
  MediaType?: string
  URL?: string
  Title?: string
  Credits?: string
  IsPrimary?: boolean
  Width?: number
}

/** Raw RIDB campsite fields we read (GET /facilities/{id}/campsites). */
export interface RidbCampsite {
  CampsiteType?: string
  TypeOfUse?: string
  ATTRIBUTES?: { AttributeName?: string; AttributeValue?: string }[]
  PERMITTEDEQUIPMENT?: { EquipmentName?: string }[]
}

interface RidbPage<T> {
  RECDATA?: T[]
  METADATA?: { RESULTS?: { TOTAL_COUNT?: number } }
}

/** A photo from RIDB, shown with its credit. */
export interface RidbImage {
  url: string
  credit: string | null
  title: string | null
}

/** What places.tags.ridb holds for a RIDB campground or a merged OSM one. */
export interface RidbDetails {
  facility_id: string
  /** The campground's page on Recreation.gov. */
  url: string
  image: RidbImage | null
}

/** A campground from RIDB, ready to merge with OSM's (mergeRidb). */
export interface RidbCampground {
  id: string
  name: string
  lat: number
  lng: number
  /** Only the fields RIDB knows; the others are left to OSM. */
  amenities: Partial<CampgroundAmenities>
  details: RidbDetails
}

/** Its page on Recreation.gov, where reservable sites are booked. */
export function recreationGovUrl(facilityId: string): string {
  return `https://www.recreation.gov/camping/campgrounds/${encodeURIComponent(facilityId)}`
}

/**
 * The search circle for a tile: its centre, and a radius in whole miles that
 * reaches its corners. Facilities outside the tile are dropped afterwards.
 */
export function searchCircle(bounds: TileBounds) {
  const lat = (bounds.south + bounds.north) / 2
  const lng = (bounds.west + bounds.east) / 2
  const widest = Math.cos(
    (Math.min(Math.abs(bounds.south), Math.abs(bounds.north)) * Math.PI) / 180,
  )
  const halfKm = Math.hypot(
    (TILE_DEG / 2) * KM_PER_DEG,
    (TILE_DEG / 2) * KM_PER_DEG * widest,
  )
  return { lat, lng, radiusMiles: Math.ceil(halfKm / KM_PER_MILE) + 1 }
}

/** Names of RIDB "campgrounds" that are really day-use areas. */
const DAY_USE = /\b(day[- ]use|picnic)\b/i

/** Campsite types that aren't somewhere to camp. */
const NOT_CAMPING =
  /^(management|parking|mooring|anchorage|ball field|picnic|group picnic area|lookout)$/i

function isCampingSite(site: RidbCampsite): boolean {
  return (
    (site.TypeOfUse ?? 'Overnight').toLowerCase() !== 'day' &&
    !NOT_CAMPING.test(site.CampsiteType?.trim() ?? '')
  )
}

function coordinate(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n !== 0 ? n : null
}

/**
 * The facilities worth asking for campsites: enabled campgrounds in the tile
 * with a position, and not day-use areas (RIDB files picnic areas and day-use
 * shelters as campgrounds too).
 */
export function campgroundFacilities(
  facilities: readonly RidbFacility[],
  bounds: TileBounds,
): RidbFacility[] {
  return facilities.filter((f) => {
    const lat = coordinate(f.FacilityLatitude)
    const lng = coordinate(f.FacilityLongitude)
    return (
      f.FacilityTypeDescription === 'Campground' &&
      f.Enabled !== false &&
      !!f.FacilityID &&
      !!f.FacilityName?.trim() &&
      !DAY_USE.test(f.FacilityName) &&
      lat !== null &&
      lng !== null &&
      inTile(bounds, lat, lng)
    )
  })
}

const TENT = /tent|hammock/i
const RV = /\brv\b|trailer|fifth wheel|motorhome|caravan|camper|pop up/i

/** "Y", "Yes", "Shower Stall", "50", "Flush Toilets": a value that says yes. */
function says(value: string | undefined): boolean {
  const v = value?.trim().toLowerCase() ?? ''
  return v !== '' && !['n', 'no', 'n/a', 'none', '0', 'false'].includes(v)
}

/**
 * What a campground offers, from its campsites: tents and RVs from each
 * site's permitted equipment and type, hookups from its type and electricity
 * attributes, and the facility amenities RIDB files on campsites (showers,
 * toilets, drinking water, dump station). An amenity no site mentions stays
 * unknown, except tents, RVs and hookups when every site says what it takes.
 * `total` is RIDB's count of all the campground's campsites, when not all
 * were read.
 */
export function campsiteAmenities(
  sites: readonly RidbCampsite[],
  total = sites.length,
): Partial<CampgroundAmenities> {
  const camping = sites.filter(isCampingSite)
  const result: Partial<CampgroundAmenities> = {}
  if (sites.length === 0) return result

  const allEquipment = camping.every(
    (s) => (s.PERMITTEDEQUIPMENT ?? []).length > 0,
  )
  const takes = (pattern: RegExp, type: RegExp) =>
    camping.some(
      (s) =>
        type.test(s.CampsiteType ?? '') ||
        (s.PERMITTEDEQUIPMENT ?? []).some((e) =>
          pattern.test(e.EquipmentName ?? ''),
        ),
    )
  const tents = takes(TENT, /\btent\b/i)
  const rvs = takes(RV, /\brv\b/i)
  if (camping.length > 0) {
    result.tents = tents || (allEquipment ? false : null)
    result.rvs = rvs || (allEquipment ? false : null)
  }

  const attributes = camping.flatMap((s) => s.ATTRIBUTES ?? [])
  const has = (name: RegExp) =>
    attributes.some(
      (a) => name.test(a.AttributeName ?? '') && says(a.AttributeValue),
    )
  const electric = camping.some((s) =>
    /(^|\s)electric$/i.test(s.CampsiteType?.trim() ?? ''),
  )
  if (electric || has(/^(electricity hookup|full hookup|electric hookups)$/i)) {
    result.hookups = true
  } else if (
    camping.length > 0 &&
    camping.every((s) => /nonelectric$/i.test(s.CampsiteType ?? ''))
  ) {
    result.hookups = false
  }
  if (
    has(
      /^(water hookups?|drinking water.*|water spigot|water \(seasonal\)|accessible drinking water)$/i,
    )
  ) {
    result.drinking_water = true
  }
  if (has(/^(shower\/bath type|(accessible |coin )?showers.*)$/i))
    result.showers = true
  if (has(/toilets/i)) result.toilets = true
  if (has(/^dump station$/i)) result.dump_station = true

  // Sites to camp on: those read, scaled up to the total when not all were.
  const share = camping.length / sites.length
  const count = Math.round(Math.max(total, sites.length) * share)
  if (count > 0) result.capacity = count
  return result
}

/** "$25", "$20.00 per night": a price in RIDB's free-text fee description. */
function feeAmount(description: string | undefined): string | null {
  const text = description?.replace(/<[^>]*>/g, ' ') ?? ''
  return /\$\s?\d+(\.\d\d)?/.exec(text)?.[0].replace(/\s/g, '') ?? null
}

function webUrl(value: string | undefined): string | null {
  const url = value?.trim()
  return url && /^https?:\/\/\S+$/i.test(url) ? url : null
}

/**
 * The photo to show: the primary image, else the first; at the smallest of
 * RIDB's sizes that is still at least 300 px wide (or the largest there is).
 */
export function pickImage(media: readonly RidbMedia[] = []): RidbImage | null {
  const images = media.filter((m) => m.MediaType === 'Image' && webUrl(m.URL))
  if (images.length === 0) return null
  const chosen = images.find((m) => m.IsPrimary) ?? images[0]
  const sameTitle = images.filter((m) => m.Title === chosen.Title)
  const bySize = [...sameTitle].sort((a, b) => (a.Width ?? 0) - (b.Width ?? 0))
  const image =
    bySize.find((m) => (m.Width ?? 0) >= 300) ?? bySize[bySize.length - 1]
  return {
    url: image.URL!.trim(),
    credit: image.Credits?.trim() || null,
    title: image.Title?.trim() || null,
  }
}

/**
 * RIDB names are often in capitals ("COTTONWOOD CAMPGROUND (IA)"): those are
 * title-cased, keeping short words in brackets ("(IA)", "(NE)") as they are.
 */
export function displayName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ')
  if (/[a-z]/.test(trimmed)) return trimmed
  return trimmed
    .toLowerCase()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase())
    .replace(
      /\(([a-z]{1,3})\)/gi,
      (_, abbr: string) => `(${abbr.toUpperCase()})`,
    )
}

/** A RIDB facility and its campsites, as a campground. Null if it's not one. */
export function toCampground(
  facility: RidbFacility,
  sites: readonly RidbCampsite[],
  totalSites = sites.length,
): RidbCampground | null {
  // A campground with campsites listed needs one to camp on; one without any
  // (primitive camping) is kept.
  if (sites.length > 0 && !sites.some(isCampingSite)) return null
  const id = String(facility.FacilityID)
  const reservable = facility.Reservable === true
  const website =
    webUrl(
      facility.LINK?.find((l) => l.LinkType === 'Official Web Site')?.URL,
    ) ?? null
  const fee = feeAmount(facility.FacilityUseFeeDescription)
  const amenities: Partial<CampgroundAmenities> = {
    ...campsiteAmenities(sites, totalSites),
    reservation: reservable ? 'yes' : 'no',
    reservation_url: reservable
      ? (webUrl(facility.FacilityReservationURL) ?? recreationGovUrl(id))
      : null,
    ownership: 'public',
  }
  if (fee) Object.assign(amenities, { fee: true, fee_amount: fee })
  if (website) amenities.website = website
  const phone = facility.FacilityPhone?.trim()
  if (phone) amenities.phone = phone
  const operator = facility.ORGANIZATION?.[0]?.OrgName?.trim()
  if (operator) amenities.operator = operator
  return {
    id,
    name: displayName(facility.FacilityName!),
    lat: coordinate(facility.FacilityLatitude)!,
    lng: coordinate(facility.FacilityLongitude)!,
    amenities,
    details: {
      facility_id: id,
      url: recreationGovUrl(id),
      image: pickImage(facility.MEDIA),
    },
  }
}

/** RIDB couldn't be asked: down, refusing the key, or rate-limiting. */
export class RidbError extends Error {
  override name = 'RidbError'
}

export interface RidbOptions {
  apiKey: string
  fetchFn?: typeof fetch
  /** Gives up at this time (ms since epoch). */
  deadline: number
  now?: () => number
  /** Waits before retrying a 429 (a test double skips the wait). */
  sleep?: (ms: number) => Promise<void>
}

async function getPage<T>(
  path: string,
  params: Record<string, string | number>,
  {
    apiKey,
    fetchFn = fetch,
    deadline,
    now = Date.now,
    sleep = delay,
  }: RidbOptions,
): Promise<RidbPage<T>> {
  const url = new URL(`${RIDB_API}/${path}`)
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value))
  }
  for (let attempt = 0; ; attempt++) {
    const remaining = deadline - now()
    if (remaining <= 0) throw new RidbError('RIDB: out of time')
    let response: Response
    try {
      response = await fetchFn(url.toString(), {
        headers: { apikey: apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(remaining),
      })
    } catch (error) {
      throw new RidbError(
        `RIDB: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (response.status === 429 && attempt === 0) {
      await response.body?.cancel()
      const wait = Number(response.headers.get('retry-after') ?? '1') * 1000
      if (Number.isFinite(wait) && wait <= MAX_RETRY_AFTER_MS) {
        await sleep(Math.max(wait, 0))
        continue
      }
      throw new RidbError('RIDB: HTTP 429')
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw new RidbError(`RIDB: HTTP ${response.status}`)
    }
    const body = (await response.json()) as RidbPage<T>
    if (!Array.isArray(body?.RECDATA))
      throw new RidbError('RIDB: no RECDATA in answer')
    return body
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Every page of a listing, up to maxPages. Returns the items and RIDB's total. */
async function getAll<T>(
  path: string,
  params: Record<string, string | number>,
  maxPages: number,
  options: RidbOptions,
): Promise<{ items: T[]; total: number }> {
  const items: T[] = []
  let total = 0
  for (let page = 0; page < maxPages; page++) {
    const body = await getPage<T>(
      path,
      { ...params, limit: PAGE_LIMIT, offset: page * PAGE_LIMIT },
      options,
    )
    const records = body.RECDATA!
    items.push(...records)
    total = Number(body.METADATA?.RESULTS?.TOTAL_COUNT ?? items.length)
    if (records.length < PAGE_LIMIT || items.length >= total) break
  }
  return { items, total: Math.max(total, items.length) }
}

/** The tile's RIDB campgrounds. Throws RidbError when RIDB can't be asked. */
export async function fetchRidbCampgrounds(
  bounds: TileBounds,
  options: RidbOptions,
): Promise<RidbCampground[]> {
  const { lat, lng, radiusMiles } = searchCircle(bounds)
  const { items: facilities } = await getAll<RidbFacility>(
    'facilities',
    { latitude: lat, longitude: lng, radius: radiusMiles, full: 'true' },
    MAX_FACILITY_PAGES,
    options,
  )
  const campgrounds: RidbCampground[] = []
  for (const facility of campgroundFacilities(facilities, bounds)) {
    const { items: sites, total } = await getAll<RidbCampsite>(
      `facilities/${encodeURIComponent(facility.FacilityID)}/campsites`,
      {},
      MAX_SITE_PAGES,
      options,
    )
    const campground = toCampground(facility, sites, total)
    if (campground) campgrounds.push(campground)
  }
  return campgrounds
}
