// RIDB coverage report (issue #68): how many federal campgrounds RIDB has
// along a corridor, how many the worker merges with an OSM campground and
// how many it adds. Runs the worker's own pipeline (Overpass and RIDB →
// tilePlaces) on each tile, without the database. Not deployed: run it by
// hand (it needs Overpass and RIDB, so not from the dev sandbox), e.g.
//
//   CONTACT_EMAIL=you@example.com RIDB_API_KEY=… deno run --allow-net \
//     --allow-env places-worker/ridb_report.ts [tile keys...]
//
// With no tile keys it reports the test corridor, Mitchell, SD → Waterloo, IA.
import { distanceM } from '../_shared/places/mod.ts'
import { contactUserAgent } from '../_shared/user_agent.ts'
import { TEST_CORRIDOR } from './campground_report.ts'
import { tilePlaces } from './index.ts'
import { fetchOverpass, OVERPASS_SERVERS, parseElements } from './overpass.ts'
import { fetchRidbCampgrounds, type RidbCampground } from './ridb.ts'
import type { StoredPlace } from './store.ts'
import { type TileBounds, tileBounds } from './tiles.ts'

/**
 * A light Overpass query for the report: only the tile's campgrounds, which
 * is all the merge needs (parks only set parents). Public Overpass is often
 * too busy for the worker's full query on every tile of a corridor.
 */
export function campgroundQuery({ south, west, north, east }: TileBounds) {
  return [
    `[out:json][timeout:60][bbox:${south},${west},${north},${east}];`,
    'nwr["tourism"~"^(camp_site|caravan_site)$"]->.c;',
    'node.c;',
    'out body qt;',
    '(way.c; relation.c;);',
    'out tags bb qt;',
  ].join('\n')
}

/** One RIDB campground, and what the worker did with it. */
export interface ReportEntry {
  tile: string
  campground: RidbCampground
  /** The OSM campground it was merged into, if any. */
  mergedInto: StoredPlace | null
  /** Else the closest OSM campground, and how far it is, to check misses. */
  closest: { place: StoredPlace; m: number } | null
}

/** The tile's RIDB campgrounds, each merged into an OSM one or added. */
export function tileEntries(
  tile: string,
  elements: Parameters<typeof parseElements>[0],
  ridb: readonly RidbCampground[],
): ReportEntry[] {
  const { places } = tilePlaces(elements, tileBounds(tile), ridb)
  const osm = places.filter((p) => p.kind === 'campground' && !p.source)
  return ridb.map((campground) => {
    const mergedInto =
      osm.find(
        (p) =>
          (p.tags.ridb as { facility_id?: string } | undefined)?.facility_id ===
          campground.id,
      ) ?? null
    let closest: ReportEntry['closest'] = null
    for (const place of osm) {
      const m = distanceM(place, campground)
      if (!closest || m < closest.m) closest = { place, m }
    }
    return { tile, campground, mergedInto, closest }
  })
}

/** The report as Markdown. */
export function formatRidbReport(
  entries: readonly ReportEntry[],
  tiles: { done: number; failed: string[] },
): string {
  const merged = entries.filter((e) => e.mergedInto)
  const added = entries.filter((e) => !e.mergedInto)
  const lines = [
    `**${entries.length} RIDB campgrounds** in ${tiles.done} tiles` +
      (tiles.failed.length
        ? ` (${tiles.failed.length} tiles failed: ${tiles.failed.join(', ')})`
        : '') +
      `: ${merged.length} merged with an OSM campground, ${added.length} new.`,
    '',
    '| RIDB campground | Tile | Merged into (OSM) | Closest OSM campground |',
    '| --- | --- | --- | --- |',
  ]
  for (const e of [...merged, ...added]) {
    const closest = e.closest
      ? `${e.closest.place.name} (${Math.round(e.closest.m)} m)`
      : '–'
    lines.push(
      `| ${e.campground.name} (${e.campground.id}) | ${e.tile} | ` +
        `${e.mergedInto ? `${e.mergedInto.name} (${e.mergedInto.source_id})` : '–'} | ` +
        `${e.mergedInto ? '' : closest} |`,
    )
  }
  return lines.join('\n')
}

export interface RidbReportOptions {
  fetchFn?: typeof fetch
  servers?: readonly string[]
  userAgent: string
  apiKey: string
  /** Pause between tiles, to be gentle with Overpass and RIDB. */
  pauseMs?: number
  /** Per tile. */
  tileTimeoutMs?: number
  /** Passes over the tiles that failed. */
  retries?: number
  log?: (line: string) => void
}

/** Fetches each tile in turn and reports on its RIDB campgrounds. */
export async function runRidbReport(
  tiles: readonly string[],
  {
    fetchFn = fetch,
    servers = OVERPASS_SERVERS,
    userAgent,
    apiKey,
    pauseMs = 2000,
    tileTimeoutMs = 90_000,
    retries = 3,
    log = console.error,
  }: RidbReportOptions,
): Promise<string> {
  const entries: ReportEntry[] = []
  const ridbByTile = new Map<string, RidbCampground[]>()
  let failed: string[] = []
  let todo = [...tiles]
  for (let pass = 0; pass <= retries && todo.length > 0; pass++) {
    failed = []
    for (const [i, tile] of todo.entries()) {
      if ((pass > 0 || i > 0) && pauseMs > 0) {
        await new Promise((r) => setTimeout(r, pauseMs))
      }
      try {
        const bounds = tileBounds(tile)
        const deadline = Date.now() + tileTimeoutMs
        // RIDB first: a tile without federal campgrounds needs no Overpass.
        const ridb =
          ridbByTile.get(tile) ??
          (await fetchRidbCampgrounds(bounds, { apiKey, fetchFn, deadline }))
        ridbByTile.set(tile, ridb)
        const elements =
          ridb.length === 0
            ? []
            : await fetchOverpass(campgroundQuery(bounds), {
                fetchFn,
                servers,
                userAgent,
                deadline,
              })
        const found = tileEntries(tile, elements, ridb)
        entries.push(...found)
        log(
          `${tile}: ${found.length} RIDB campgrounds` +
            found
              .map(
                (e) =>
                  `\n  ${e.campground.name} (${e.campground.id}): ` +
                  (e.mergedInto
                    ? `merged into ${e.mergedInto.name}`
                    : `new${e.closest ? `, closest OSM ${e.closest.place.name} at ${Math.round(e.closest.m)} m` : ''}`),
              )
              .join(''),
        )
      } catch (error) {
        log(
          `${tile}: failed: ${error instanceof Error ? error.message : error}`,
        )
        failed.push(tile)
      }
    }
    todo = failed
  }
  return formatRidbReport(entries, {
    done: tiles.length - failed.length,
    failed,
  })
}

if (import.meta.main) {
  console.log(
    await runRidbReport(Deno.args.length ? Deno.args : TEST_CORRIDOR, {
      userAgent: contactUserAgent(),
      apiKey: Deno.env.get('RIDB_API_KEY') ?? '',
    }),
  )
}
