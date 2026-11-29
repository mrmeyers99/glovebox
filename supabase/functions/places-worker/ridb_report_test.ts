import { assertEquals, assertStringIncludes } from '@std/assert'
import type { OverpassElement } from './overpass.ts'
import type { RidbCampground } from './ridb.ts'
import {
  campgroundQuery,
  formatRidbReport,
  runRidbReport,
  tileEntries,
} from './ridb_report.ts'
import { tileBounds } from './tiles.ts'
import fixture from './testdata/overpass_tile.json' with { type: 'json' }

const elements = fixture.elements as unknown as OverpassElement[]
const TILE = '43.5_-98.5'

function camp(
  id: string,
  name: string,
  lat: number,
  lng: number,
): RidbCampground {
  return {
    id,
    name,
    lat,
    lng,
    amenities: { reservation: 'no' },
    details: {
      facility_id: id,
      url: `https://www.recreation.gov/camping/campgrounds/${id}`,
      image: null,
    },
  }
}

const RIDB = [
  camp('501', 'Lake Mitchell Campground', 43.7402, -98.0502),
  camp('502', 'James River Camp', 43.6, -98.2),
]

Deno.test('tileEntries says which RIDB campgrounds were merged', () => {
  const entries = tileEntries(TILE, elements, RIDB)
  assertEquals(
    entries.map((e) => [e.campground.id, e.mergedInto?.source_id ?? null]),
    [
      ['501', 'node/104'],
      ['502', null],
    ],
  )
  assertEquals(entries[1].closest?.place.source_id, 'node/106')
  assertEquals(tileEntries(TILE, [], RIDB)[0].closest, null)
})

Deno.test('formatRidbReport counts merged and new campgrounds', () => {
  const report = formatRidbReport(tileEntries(TILE, elements, RIDB), {
    done: 1,
    failed: ['44.0_-98.5'],
  })
  assertStringIncludes(
    report,
    '**2 RIDB campgrounds** in 1 tiles (1 tiles failed: 44.0_-98.5): 1 merged with an OSM campground, 1 new.',
  )
  assertStringIncludes(
    report,
    '| Lake Mitchell Campground (501) | 43.5_-98.5 | Lake Mitchell Campground (node/104) |  |',
  )
  assertStringIncludes(
    report,
    '| James River Camp (502) | 43.5_-98.5 | – | Campground at Firesteel Park (',
  )
  assertStringIncludes(
    formatRidbReport(tileEntries(TILE, [], RIDB), { done: 1, failed: [] }),
    '| James River Camp (502) | 43.5_-98.5 | – | – |',
  )
})

Deno.test('runRidbReport fetches each tile and retries failures', async () => {
  let overpassCalls = 0
  let ridbCalls = 0
  const fetchFn = ((input: string) => {
    const url = new URL(input)
    if (url.host === 'ridb.recreation.gov') {
      ridbCalls++
      return Promise.resolve(
        Response.json(
          url.pathname.endsWith('/facilities')
            ? {
                RECDATA: [
                  {
                    FacilityID: '502',
                    FacilityName: 'James River Camp',
                    FacilityTypeDescription: 'Campground',
                    FacilityLatitude: 43.6,
                    FacilityLongitude: -98.2,
                  },
                ],
              }
            : { RECDATA: [] },
        ),
      )
    }
    // The first Overpass request fails; the retry pass gets the answer.
    return Promise.resolve(
      ++overpassCalls === 1
        ? new Response('busy', { status: 504 })
        : Response.json(fixture),
    )
  }) as typeof fetch
  const log: string[] = []
  const report = await runRidbReport([TILE], {
    fetchFn,
    servers: ['https://overpass.example/api'],
    userAgent: 'test',
    apiKey: 'key',
    pauseMs: 1,
    log: (line) => log.push(line),
  })
  assertStringIncludes(report, '**1 RIDB campgrounds** in 1 tiles: 0 merged')
  assertEquals(log.length, 2)
  assertStringIncludes(log[0], 'failed')
  assertStringIncludes(
    log[1],
    `${TILE}: 1 RIDB campgrounds\n  James River Camp (502): new, closest OSM`,
  )
  // RIDB is asked once per tile, even when Overpass is retried.
  assertEquals(ridbCalls, 2)
})

Deno.test(
  'runRidbReport skips Overpass for a tile without RIDB campgrounds',
  async () => {
    const hosts: string[] = []
    const fetchFn = ((input: string) => {
      hosts.push(new URL(input).host)
      return Promise.resolve(Response.json({ RECDATA: [] }))
    }) as typeof fetch
    const log: string[] = []
    const report = await runRidbReport([TILE], {
      fetchFn,
      userAgent: 'test',
      apiKey: 'key',
      log: (line) => log.push(line),
    })
    assertEquals(hosts, ['ridb.recreation.gov'])
    assertEquals(log, [`${TILE}: 0 RIDB campgrounds`])
    assertStringIncludes(report, '**0 RIDB campgrounds** in 1 tiles: 0 merged')
  },
)

Deno.test("campgroundQuery asks only for the tile's campgrounds", () => {
  const query = campgroundQuery(tileBounds(TILE))
  assertStringIncludes(query, '[bbox:43.5,-98.5,44,-98]')
  assertStringIncludes(query, 'nwr["tourism"~"^(camp_site|caravan_site)$"]')
})
