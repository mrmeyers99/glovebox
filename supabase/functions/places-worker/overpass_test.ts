import {
  assert,
  assertAlmostEquals,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  ARTWORK_TYPES,
  HISTORIC_NEEDS_WIKIDATA,
  HISTORIC_SITES,
  isCandidate,
  MEMORIAL_STATUES,
  NATURAL,
  PARKS,
  TOURISM_ATTRACTIONS,
  TOURISM_CAMPGROUNDS,
} from '../_shared/places/mod.ts'
import {
  buildQuery,
  errorText,
  fetchOverpass,
  serverTimeoutMs,
  OVERPASS_SERVERS,
  OverpassUnavailableError,
  type OverpassElement,
  parseElements,
} from './overpass.ts'
import { tileBounds } from './tiles.ts'
import fixture from './testdata/overpass_tile.json' with { type: 'json' }

const elements = fixture.elements as unknown as OverpassElement[]

Deno.test(
  'buildQuery limits the query to the tile and asks for every candidate tag',
  () => {
    const query = buildQuery(tileBounds('43.5_-98.5'))
    assertStringIncludes(
      query,
      '[out:json][timeout:90][bbox:43.5,-98.5,44,-98];',
    )
    assertStringIncludes(
      query,
      'nwr["tourism"~"^(attraction|museum|viewpoint|zoo|theme_park|gallery|aquarium)$"]["name"];',
    )
    // Campgrounds, named or not.
    assertStringIncludes(
      query,
      'nwr["tourism"~"^(camp_site|caravan_site)$"]->.camps;',
    )
    assertStringIncludes(query, '  .camps;\n)->.found;')
    // The parks each campground is in or near, with their outlines.
    assertStringIncludes(query, '.campNodes is_in->.campAreas;')
    assertStringIncludes(
      query,
      'relation(pivot.campAreas)["leisure"~"^(nature_reserve|park)$"];',
    )
    assertStringIncludes(
      query,
      'way(around.camps:1000)["boundary"~"^(national_park|protected_area)$"];',
    )
    assertStringIncludes(query, '.parks out body geom qt;')
    assertStringIncludes(
      query,
      'nwr["boundary"="national_park"]["wikidata"]["name"];',
    )
    assertStringIncludes(query, 'node.found;\nout body qt;')
    assertStringIncludes(
      query,
      '(way.found; relation.found;)->.areas;\n(.areas; - .parks;);\nout tags bb qt;',
    )
  },
)

Deno.test('every tag combination the query asks for is a candidate', () => {
  // The query is built from candidates.ts's lists; this keeps the two in step.
  const name = 'X'
  const tagSets = [
    ...[...TOURISM_ATTRACTIONS, ...TOURISM_CAMPGROUNDS].map((tourism) => ({
      tourism,
    })),
    ...[...ARTWORK_TYPES].map((artwork_type) => ({
      tourism: 'artwork',
      artwork_type,
    })),
    ...[...HISTORIC_SITES, 'windmill'].map((historic) => ({ historic })),
    ...[...MEMORIAL_STATUES].map((memorial) => ({
      historic: 'memorial',
      memorial,
    })),
    ...[...HISTORIC_NEEDS_WIKIDATA].map((historic) => ({
      historic,
      wikidata: 'Q1',
    })),
    ...[...NATURAL].map((natural) => ({ natural })),
    { waterway: 'waterfall' },
    { man_made: 'windmill' },
    ...PARKS.map(([key, value]) => ({ [key]: value, wikidata: 'Q1' })),
  ]
  for (const tags of tagSets) {
    assert(isCandidate({ name, ...tags }), JSON.stringify(tags))
  }
})

Deno.test('parseElements keeps named candidates with a position', () => {
  const places = parseElements(elements)
  assertEquals(
    places.map((p) => p.id),
    [
      'node/101',
      'node/104',
      'node/105',
      // Unnamed campgrounds are kept (finishCampgrounds names them).
      'node/106',
      'node/107',
      'node/108',
      'way/201',
      'way/202',
      'way/203',
      'relation/301',
    ],
  )
  const camp = places.find((p) => p.id === 'node/104')!
  assertEquals(camp.kind, 'campground')
  assertEquals(camp.category, 'tourism=camp_site')
  assertEquals(camp.outline, null)
  // Only the tags the app uses are kept.
  assertEquals(camp.tags, {
    tourism: 'camp_site',
    tents: 'yes',
    shower: 'yes',
    'addr:city': 'Mitchell',
  })
  const park = places.find((p) => p.id === 'way/202')!
  assertAlmostEquals(park.lat, 43.74)
  assertAlmostEquals(park.lng, -98.05)
  assertEquals(park.outline, [
    [43.72, -98.08],
    [43.72, -98.02],
    [43.76, -98.02],
    [43.76, -98.08],
  ])
  assertEquals(park.wikidata, 'Q6477924')
  // A malformed Wikidata tag is dropped (places.wikidata must be a QID).
  assertEquals(places.find((p) => p.id === 'node/105')!.wikidata, null)
})

Deno.test(
  'parseElements places an outline without bounds by its points',
  () => {
    const [park] = parseElements([
      {
        type: 'relation',
        id: 9,
        tags: { name: 'P', leisure: 'park', wikidata: 'Q9' },
        members: [
          {
            type: 'way',
            ref: 1,
            role: 'outer',
            geometry: [{ lat: 1, lon: 2 }, null, { lat: 3, lon: 6 }],
          },
          { type: 'node', ref: 2, role: '' },
        ],
      },
    ])
    assertEquals([park.lat, park.lng], [2, 4])
    assertEquals(
      parseElements([
        {
          type: 'way',
          id: 1,
          tags: { name: 'A', tourism: 'museum' },
          geometry: [],
        },
      ]),
      [],
    )
  },
)

Deno.test('parseElements drops nodes without coordinates', () => {
  assertEquals(
    parseElements([
      { type: 'node', id: 1, tags: { name: 'A', tourism: 'museum' } },
    ]),
    [],
  )
})

function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function fakeFetch(
  answers: Record<string, () => Response | Promise<Response>>,
) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetchFn = ((input: string, init?: RequestInit) => {
    calls.push({ url: input, init })
    const reply = answers[new URL(input).host]
    return reply
      ? Promise.resolve().then(reply)
      : Promise.reject(new TypeError('connection reset'))
  }) as typeof fetch
  return { calls, fetchFn }
}

const options = {
  userAgent: 'Glovebox/1.0 (test; ops@example.com)',
  deadline: Date.now() + 60_000,
}

Deno.test(
  'fetchOverpass sends the query in a GET with a contact User-Agent',
  async () => {
    const { calls, fetchFn } = fakeFetch({
      'overpass-api.de': () => answer(fixture),
    })
    const result = await fetchOverpass('[out:json];node(1);out;', {
      ...options,
      fetchFn,
    })
    assertEquals(result.length, elements.length)
    assertEquals(calls.length, 1)
    const url = new URL(calls[0].url)
    assertEquals(url.origin + url.pathname, OVERPASS_SERVERS[0])
    assertEquals(url.searchParams.get('data'), '[out:json];node(1);out;')
    assertEquals(calls[0].init?.method, undefined)
    assertEquals(calls[0].init?.body, undefined)
    const headers = new Headers(calls[0].init?.headers)
    assertEquals(headers.get('user-agent'), options.userAgent)
    assertEquals(headers.get('accept'), 'application/json')
  },
)

Deno.test('fetchOverpass tries the next server when one fails', async () => {
  const { calls, fetchFn } = fakeFetch({
    'overpass-api.de': () => answer({ error: 'busy' }, 429),
    'overpass.kumi.systems': () =>
      answer({
        elements: [],
        remark: 'runtime error: Query timed out in "query" at line 3',
      }),
    'overpass.private.coffee': () => answer({ elements: [elements[0]] }),
  })
  const result = await fetchOverpass('q', { ...options, fetchFn })
  assertEquals(result, [elements[0]])
  assertEquals(calls.length, 3)
})

Deno.test('fetchOverpass reports every server when none answers', async () => {
  const { fetchFn } = fakeFetch({
    'overpass.kumi.systems': () => answer({ nothing: true }),
    'overpass.private.coffee': () => new Response('<html>oops</html>'),
  })
  const error = await assertRejects(
    () => fetchOverpass('q', { ...options, fetchFn }),
    OverpassUnavailableError,
  )
  assertStringIncludes(String(error), 'overpass-api.de: connection reset')
  assertStringIncludes(
    String(error),
    'overpass.kumi.systems: no elements in answer',
  )
  assertStringIncludes(String(error), 'overpass.private.coffee:')
})

Deno.test(
  'fetchOverpass reports timeouts and stops at the deadline',
  async () => {
    let clock = 0
    const fetchFn = (() => {
      clock = 1000
      return Promise.reject(
        new DOMException('Signal timed out.', 'TimeoutError'),
      )
    }) as typeof fetch
    const error = await assertRejects(() =>
      fetchOverpass('q', {
        ...options,
        fetchFn,
        deadline: 1000,
        now: () => clock,
      }),
    )
    assertStringIncludes(
      String(error),
      'overpass-api.de: timed out; overpass.kumi.systems: out of time',
    )
  },
)

Deno.test('fetchOverpass reports non-Error failures', async () => {
  const fetchFn = (() => Promise.reject('boom')) as typeof fetch
  const error = await assertRejects(() =>
    fetchOverpass('q', {
      ...options,
      fetchFn,
      servers: ['https://a.example/api'],
    }),
  )
  assertStringIncludes(String(error), 'a.example: boom')
})

Deno.test(
  'fetchOverpass gives the first server most of the time left',
  async () => {
    const timeouts: number[] = []
    const realTimeout = AbortSignal.timeout
    AbortSignal.timeout = (ms: number) => {
      timeouts.push(ms)
      return realTimeout.call(AbortSignal, ms)
    }
    try {
      const fetchFn = (() =>
        Promise.reject(new TypeError('refused'))) as typeof fetch
      await assertRejects(() =>
        fetchOverpass('q', {
          ...options,
          fetchFn,
          deadline: 130_000,
          now: () => 0,
        }),
      )
    } finally {
      AbortSignal.timeout = realTimeout
    }
    assertEquals(timeouts, [90_000, 110_000, 130_000])
  },
)

Deno.test('serverTimeoutMs keeps time back for the servers after it', () => {
  assertEquals(serverTimeoutMs(130_000, 3), 90_000)
  assertEquals(serverTimeoutMs(40_000, 2), 20_000)
  assertEquals(serverTimeoutMs(20_000, 1), 20_000)
  // Short on time: an even share, as before.
  assertEquals(serverTimeoutMs(30_000, 3), 10_000)
})

Deno.test('fetchOverpass says why a server refused', async () => {
  const page =
    '<html><head><style>p { x: 1 }</style></head><body><h1>Not Acceptable</h1>\n' +
    '<p>An appropriate representation   was not found.</p></body></html>'
  const { fetchFn } = fakeFetch({
    'overpass-api.de': () => new Response(page, { status: 406 }),
  })
  const error = await assertRejects(() =>
    fetchOverpass('q', { ...options, fetchFn, servers: [OVERPASS_SERVERS[0]] }),
  )
  assertStringIncludes(
    String(error),
    'overpass-api.de: HTTP 406: Not Acceptable An appropriate representation was not found.',
  )
})

Deno.test('errorText is empty when the body cannot be read', async () => {
  const response = new Response('x', { status: 502 })
  await response.body!.cancel()
  assertEquals(await errorText(response), '')
  assertEquals(await errorText(new Response(null, { status: 502 })), '')
})
