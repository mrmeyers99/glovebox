import { invokeRequest, userToken } from '../_shared/test_env.ts'
import { assertEquals, assertStringIncludes } from '@std/assert'
import {
  type CampgroundAmenities,
  parseAmenities,
} from '../_shared/places/mod.ts'
import {
  createHandler,
  type Deps,
  MAX_TILES_PER_RUN,
  PAUSE_MS,
  START_BEFORE_MS,
} from './index.ts'
import type { ClaimedTile, StoredPlace, TileStore } from './store.ts'
import fixture from './testdata/overpass_tile.json' with { type: 'json' }
import campsites from './testdata/ridb_campsites.json' with { type: 'json' }

Deno.env.set('CONTACT_EMAIL', 'ops@example.com')

/** An in-memory queue: `due` tiles are handed out in order. */
function memoryStore(due: string[], overrides: Partial<TileStore> = {}) {
  const stored = new Map<string, StoredPlace[]>()
  const sources = new Map<string, readonly string[]>()
  const done = new Map<string, boolean>()
  const failed: { tileKey: string; error: string; retryAt: Date }[] = []
  const pauses: { until: Date; reason: string }[] = []
  const queue = [...due]
  const store: TileStore = {
    claim(limit) {
      const tiles: ClaimedTile[] = queue
        .splice(0, limit)
        .map((tile_key) => ({ tile_key, attempts: 2 }))
      return Promise.resolve(tiles)
    },
    store(tileKey, places, placeSources, isDone = true) {
      stored.set(tileKey, places)
      sources.set(tileKey, placeSources)
      done.set(tileKey, isDone)
      return Promise.resolve(places.length)
    },
    fail(tileKey, error, retryAt) {
      failed.push({ tileKey, error, retryAt })
      return Promise.resolve()
    },
    pause(until, reason) {
      pauses.push({ until, reason })
      return Promise.resolve()
    },
    ...overrides,
  }
  return { store, stored, sources, done, failed, pauses, queue }
}

function overpass(reply: () => Response = () => Response.json(fixture)) {
  const requests: Request[] = []
  const fetchFn = ((input: string, init?: RequestInit) => {
    requests.push(new Request(input, init))
    return Promise.resolve(reply())
  }) as typeof fetch
  return { requests, fetchFn }
}

/** A request like pg_cron's (pg_net), with the secret key. */
function cronRequest(method = 'POST'): Request {
  return new Request('http://127.0.0.1:54321/functions/v1/places-worker', {
    method,
    headers: { apikey: 'sb_secret_test', 'content-type': 'application/json' },
    body: method === 'POST' ? '{}' : undefined,
  })
}

function run(deps: Deps, req = cronRequest()) {
  return createHandler({ servers: ['https://overpass.example/api'], ...deps })(
    req,
  )
}

Deno.test('fills a due tile with its candidate places', async () => {
  const { store, stored } = memoryStore(['43.5_-98.5'])
  const { requests, fetchFn } = overpass()
  const res = await run({ store, fetchFn })
  assertEquals(res.status, 200)
  assertEquals(await res.json(), {
    tiles: [{ tile_key: '43.5_-98.5', status: 'done', places: 7 }],
  })

  assertEquals(requests.length, 1)
  assertEquals(
    requests[0].headers.get('user-agent'),
    'Glovebox/1.0 (road-trip planner; ops@example.com)',
  )
  assertEquals(requests[0].method, 'GET')
  const query = new URL(requests[0].url).searchParams.get('data')!
  assertStringIncludes(query, '[bbox:43.5,-98.5,44,-98]')

  const places = stored.get('43.5_-98.5')!
  // The Corn Palace node and building are one place; the reserve centred in
  // the next tile north is left to that tile; the unnamed campground next to
  // Lake Mitchell Campground is the same campground; Firesteel Park has no
  // Wikidata item, so it is only used to name the campground in it.
  assertEquals(
    places.map((p) => p.source_id),
    [
      'node/101',
      'node/104',
      'node/105',
      'node/106',
      'node/108',
      'way/202',
      'relation/301',
    ],
  )
  const cornPalace = places[0]
  assertEquals(cornPalace.wikidata, 'Q1135328')
  assertEquals(cornPalace.tags.website, 'https://cornpalace.com')
  const camp = places.find((p) => p.source_id === 'node/104')!
  assertEquals(camp.kind, 'campground')
  assertEquals(camp.parent_source_id, 'way/202')
  assertEquals(camp.tags.amenities, {
    ...parseAmenities('tourism=camp_site', {}),
    tents: true,
    showers: true,
  })
  const inPark = places.find((p) => p.source_id === 'node/106')!
  assertEquals(inPark.name, 'Campground at Firesteel Park')
  assertEquals(inPark.parent_source_id, null)
  assertEquals((inPark.tags.amenities as CampgroundAmenities).toilets, true)
  const alone = places.find((p) => p.source_id === 'node/108')!
  assertEquals([alone.name, alone.kind], ['Campground', 'campground'])
  assertEquals(cornPalace.tags.amenities, undefined)
  assertEquals(
    places.find((p) => p.source_id === 'way/202')!.parent_source_id,
    null,
  )
})

Deno.test(
  'fills up to MAX_TILES_PER_RUN tiles, one claim at a time',
  async () => {
    const tiles = ['43.5_-98.5', '43.5_-98.0', '43.5_-97.5', '43.5_-97.0']
    const { store, stored, queue } = memoryStore(tiles)
    const { fetchFn } = overpass(() => Response.json({ elements: [] }))
    const res = await run({ store, fetchFn })
    const body = await res.json()
    assertEquals(body.tiles.length, MAX_TILES_PER_RUN)
    assertEquals([...stored.keys()], tiles.slice(0, MAX_TILES_PER_RUN))
    assertEquals(queue, tiles.slice(MAX_TILES_PER_RUN))
  },
)

Deno.test('starts no tile after START_BEFORE_MS', async () => {
  const { store, queue } = memoryStore(['43.5_-98.5', '43.5_-98.0'])
  let clock = 0
  const { fetchFn } = overpass(() => {
    clock += START_BEFORE_MS
    return Response.json({ elements: [] })
  })
  const res = await run({ store, fetchFn, now: () => clock })
  assertEquals((await res.json()).tiles.length, 1)
  assertEquals(queue, ['43.5_-98.0'])
})

Deno.test('does nothing when no tile is due', async () => {
  const { store } = memoryStore([])
  const { requests, fetchFn } = overpass()
  const res = await run({ store, fetchFn })
  assertEquals(await res.json(), { tiles: [] })
  assertEquals(requests.length, 0)
})

Deno.test(
  'marks a tile failed with a back-off when Overpass fails',
  async () => {
    const { store, failed, pauses, queue } = memoryStore([
      '43.5_-98.5',
      '43.5_-98.0',
    ])
    const { fetchFn } = overpass(() => new Response('busy', { status: 429 }))
    const now = Date.parse('2026-11-27T00:00:00Z')
    const res = await run({ store, fetchFn, now: () => now })
    const body = await res.json()
    assertEquals(body.tiles.length, 1)
    assertEquals(body.tiles[0].status, 'failed')
    assertEquals(body.tiles[0].overpass_unavailable, true)
    assertStringIncludes(body.tiles[0].error, 'overpass.example: HTTP 429')
    // Second failure in a row: retried in an hour.
    assertEquals(failed.length, 1)
    assertEquals(failed[0].retryAt.toISOString(), '2026-11-27T01:00:00.000Z')
    // No server answered: the worker pauses instead of trying the next tile.
    assertEquals(body.paused_until, '2026-11-27T00:05:00.000Z')
    assertEquals(pauses.length, 1)
    assertEquals(pauses[0].until.getTime(), now + PAUSE_MS)
    assertStringIncludes(pauses[0].reason, 'HTTP 429')
    assertEquals(queue, ['43.5_-98.0'])
  },
)

Deno.test(
  'stops the run without pausing when the pause cannot be stored',
  async () => {
    const { store, queue } = memoryStore(['43.5_-98.5', '43.5_-98.0'], {
      pause: () => Promise.reject(new Error('database down')),
    })
    const { fetchFn } = overpass(() => new Response('busy', { status: 429 }))
    const res = await run({ store, fetchFn })
    const body = await res.json()
    assertEquals(body.tiles.length, 1)
    assertEquals(body.paused_until, undefined)
    assertEquals(queue, ['43.5_-98.0'])
  },
)

Deno.test('marks a tile failed when storing fails', async () => {
  const { store, failed } = memoryStore(['43.5_-98.5'], {
    store: () => Promise.reject(new Error('deadlock detected')),
  })
  const { fetchFn } = overpass()
  const res = await run({ store, fetchFn })
  assertEquals((await res.json()).tiles[0], {
    tile_key: '43.5_-98.5',
    status: 'failed',
    error: 'deadlock detected',
  })
  assertEquals(failed[0].error, 'deadlock detected')
})

Deno.test('still answers when marking a tile failed fails', async () => {
  const { store } = memoryStore(['43.5_-98.5'], {
    store: () => Promise.reject('not an Error'),
    fail: () => Promise.reject(new Error('database down')),
  })
  const res = await run({ store, fetchFn: overpass().fetchFn })
  assertEquals((await res.json()).tiles[0].error, 'not an Error')
})

Deno.test(
  'rejects signed-in users and callers without a secret key',
  async () => {
    const { store, queue } = memoryStore(['43.5_-98.5'])
    const user = await userToken('00000000-0000-0000-0000-000000000001')
    for (const req of [
      invokeRequest(user, 'POST', {}, 'places-worker'),
      invokeRequest(undefined, 'POST', {}, 'places-worker'),
    ]) {
      const res = await run({ store }, req)
      assertEquals(res.status, 401)
      assertEquals(await res.json(), { error: 'Service role required' })
    }
    assertEquals(queue, ['43.5_-98.5'])
  },
)

Deno.test('returns 405 for other methods', async () => {
  const res = await run({ store: memoryStore([]).store }, cronRequest('GET'))
  assertEquals(res.status, 405)
})

Deno.test(
  'returns 503 without CONTACT_EMAIL, before claiming anything',
  async () => {
    const { store, queue } = memoryStore(['43.5_-98.5'])
    Deno.env.delete('CONTACT_EMAIL')
    try {
      const res = await run({ store })
      assertEquals(res.status, 503)
    } finally {
      Deno.env.set('CONTACT_EMAIL', 'ops@example.com')
    }
    assertEquals(queue, ['43.5_-98.5'])
  },
)

/** RIDB's answers for tile 43.5_-98.5: one campground OSM has, one it lacks. */
const RIDB_FACILITIES = {
  RECDATA: [
    {
      FacilityID: '501',
      FacilityName: 'LAKE MITCHELL CAMPGROUND',
      FacilityTypeDescription: 'Campground',
      FacilityLatitude: 43.7402,
      FacilityLongitude: -98.0502,
      Reservable: true,
      Enabled: true,
    },
    {
      FacilityID: '502',
      FacilityName: 'James River Camp',
      FacilityTypeDescription: 'Campground',
      FacilityLatitude: 43.6,
      FacilityLongitude: -98.2,
      Reservable: false,
      Enabled: true,
    },
  ],
}

/** Overpass and RIDB, told apart by host. */
function overpassAndRidb(
  ridb: (url: URL) => Response,
  overpassReply: () => Response = () => Response.json(fixture),
) {
  const ridbRequests: URL[] = []
  const fetchFn = ((input: string) => {
    const url = new URL(input)
    if (url.host !== 'ridb.recreation.gov') {
      return Promise.resolve(overpassReply())
    }
    ridbRequests.push(url)
    return Promise.resolve(ridb(url))
  }) as typeof fetch
  return { ridbRequests, fetchFn }
}

Deno.test('merges RIDB campgrounds into the tile', async () => {
  const { store, stored, sources } = memoryStore(['43.5_-98.5'])
  const { ridbRequests, fetchFn } = overpassAndRidb((url) =>
    url.pathname.endsWith('/facilities')
      ? Response.json(RIDB_FACILITIES)
      : url.pathname.includes('/501/')
        ? Response.json(campsites)
        : Response.json({ RECDATA: [] }),
  )
  const res = await run({ store, fetchFn, ridbApiKey: 'test-key' })
  assertEquals(await res.json(), {
    tiles: [{ tile_key: '43.5_-98.5', status: 'done', places: 8 }],
  })
  assertEquals(ridbRequests.length, 3)
  assertEquals(sources.get('43.5_-98.5'), ['osm', 'ridb'])
  const places = stored.get('43.5_-98.5')!
  const mitchell = places.find((p) => p.source_id === 'node/104')!
  assertEquals(mitchell.name, 'Lake Mitchell Campground')
  assertEquals(
    (mitchell.tags.ridb as { facility_id: string }).facility_id,
    '501',
  )
  const amenities = mitchell.tags.amenities as CampgroundAmenities
  assertEquals([amenities.reservation, amenities.capacity], ['yes', 2])
  const added = places.filter((p) => p.source === 'ridb')
  assertEquals(
    added.map((p) => [p.source_id, p.name]),
    [['502', 'James River Camp']],
  )
})

Deno.test('stores OSM places alone when RIDB fails', async () => {
  const { store, stored, sources } = memoryStore(['43.5_-98.5'])
  const { fetchFn } = overpassAndRidb(
    () => new Response('down', { status: 503 }),
  )
  const res = await run({ store, fetchFn, ridbApiKey: 'test-key' })
  assertEquals(await res.json(), {
    tiles: [{ tile_key: '43.5_-98.5', status: 'done', places: 7 }],
  })
  assertEquals(sources.get('43.5_-98.5'), ['osm'])
  assertEquals(
    stored.get('43.5_-98.5')!.some((p) => p.source === 'ridb'),
    false,
  )
})

/** RIDB answering for tile 43.5_-98.5 (see RIDB_FACILITIES). */
function ridbAnswers(url: URL): Response {
  return url.pathname.endsWith('/facilities')
    ? Response.json(RIDB_FACILITIES)
    : url.pathname.includes('/501/')
      ? Response.json(campsites)
      : Response.json({ RECDATA: [] })
}

const overpassDown = () => new Response('busy', { status: 504 })

Deno.test('stores RIDB campgrounds alone when Overpass fails', async () => {
  const { store, stored, sources, done, failed, pauses } = memoryStore([
    '43.5_-98.5',
  ])
  const { fetchFn } = overpassAndRidb(ridbAnswers, overpassDown)
  const res = await run({ store, fetchFn, ridbApiKey: 'test-key' })
  const body = await res.json()
  assertEquals(body.tiles[0].status, 'failed')
  assertEquals(body.tiles[0].overpass_unavailable, true)
  assertEquals(pauses.length, 1)
  // Stored without marking the tile done, then marked failed: OSM is retried.
  assertEquals(done.get('43.5_-98.5'), false)
  assertEquals(
    failed.map((f) => f.tileKey),
    ['43.5_-98.5'],
  )
  assertEquals(sources.get('43.5_-98.5'), ['ridb'])
  assertEquals(
    stored.get('43.5_-98.5')!.map((p) => [p.source, p.source_id, p.name]),
    [
      ['ridb', '501', 'Lake Mitchell Campground'],
      ['ridb', '502', 'James River Camp'],
    ],
  )
})

Deno.test(
  'still marks the tile failed when storing RIDB alone fails',
  async () => {
    const { store, failed } = memoryStore(['43.5_-98.5'], {
      store: () => Promise.reject(new Error('database down')),
    })
    const { fetchFn } = overpassAndRidb(ridbAnswers, overpassDown)
    const res = await run({ store, fetchFn, ridbApiKey: 'test-key' })
    assertEquals((await res.json()).tiles[0].status, 'failed')
    assertEquals(
      failed.map((f) => f.tileKey),
      ['43.5_-98.5'],
    )
  },
)

Deno.test('stores nothing when Overpass and RIDB both fail', async () => {
  const { store, stored, failed } = memoryStore(['43.5_-98.5'])
  const { fetchFn } = overpassAndRidb(
    () => new Response('down', { status: 503 }),
    overpassDown,
  )
  await run({ store, fetchFn, ridbApiKey: 'test-key' })
  assertEquals(stored.size, 0)
  assertEquals(
    failed.map((f) => f.tileKey),
    ['43.5_-98.5'],
  )
})

Deno.test('skips RIDB without an API key', async () => {
  const { store, sources } = memoryStore(['43.5_-98.5'])
  const { ridbRequests, fetchFn } = overpassAndRidb(() =>
    Response.json(RIDB_FACILITIES),
  )
  await run({ store, fetchFn, ridbApiKey: null })
  assertEquals(ridbRequests.length, 0)
  assertEquals(sources.get('43.5_-98.5'), ['osm'])
})

Deno.test('reads the RIDB API key from the environment', async () => {
  Deno.env.set('RIDB_API_KEY', ' env-key ')
  try {
    const { store } = memoryStore(['43.5_-98.5'])
    const keys: (string | null)[] = []
    const fetchFn = ((input: string, init?: RequestInit) => {
      if (new URL(input).host === 'ridb.recreation.gov') {
        keys.push(new Headers(init?.headers).get('apikey'))
        return Promise.resolve(Response.json({ RECDATA: [] }))
      }
      return Promise.resolve(Response.json(fixture))
    }) as typeof fetch
    await createHandler({
      servers: ['https://overpass.example/api'],
      store,
      fetchFn,
    })(cronRequest())
    assertEquals(keys, ['env-key'])
  } finally {
    Deno.env.delete('RIDB_API_KEY')
  }
})
