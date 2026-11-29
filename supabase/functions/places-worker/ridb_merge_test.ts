import { assertEquals } from '@std/assert'
import { parseAmenities } from '../_shared/places/mod.ts'
import type { RidbCampground } from './ridb.ts'
import {
  mergeAmenities,
  mergeRidb,
  nameWords,
  RIDB_MATCH_RADIUS_M,
  similarNames,
} from './ridb_merge.ts'
import type { StoredPlace } from './store.ts'

const EMPTY = parseAmenities('tourism=camp_site', {})
/** Degrees of latitude per metre. */
const M = 1 / 111_195

function osmCamp(
  id: string,
  name: string,
  lat: number,
  amenities = EMPTY,
): StoredPlace {
  return {
    source_id: id,
    name,
    kind: 'campground',
    category: 'tourism=camp_site',
    lat,
    lng: -97.48,
    wikidata: null,
    tags: { tourism: 'camp_site', amenities },
    parent_source_id: 'relation/1',
  }
}

function ridbCamp(id: string, name: string, lat: number): RidbCampground {
  return {
    id,
    name,
    lat,
    lng: -97.48,
    amenities: {
      tents: true,
      hookups: true,
      capacity: 76,
      reservation: 'yes',
      reservation_url: `https://www.recreation.gov/camping/campgrounds/${id}`,
      operator: 'US Army Corps of Engineers',
    },
    details: {
      facility_id: id,
      url: `https://www.recreation.gov/camping/campgrounds/${id}`,
      image: null,
    },
  }
}

Deno.test('nameWords keeps the words that name the campground', () => {
  assertEquals(nameWords('COTTONWOOD (NE)'), ['cottonwood'])
  assertEquals(nameWords('Cottonwood Recreation Area Campground'), [
    'cottonwood',
  ])
  assertEquals(nameWords('Lewis & Clark Primitive Camping'), [
    'lewis',
    'and',
    'clark',
  ])
})

Deno.test('similarNames matches the same name written differently', () => {
  assertEquals(similarNames('COTTONWOOD (NE)', 'Cottonwood Campground'), true)
  assertEquals(
    similarNames('Tailwater West Campground', 'West Tailwater'),
    true,
  )
  assertEquals(
    similarNames('Sugar Bottom Campground', 'Sugar Bottom Recreation Area'),
    true,
  )
  assertEquals(
    similarNames('Prairie Flower', 'Prairie Flower Campground East'),
    true,
  )
  assertEquals(similarNames('Campground', 'Camping Area'), true)
  assertEquals(similarNames('Cherry Glen', 'Acorn Valley'), false)
  assertEquals(similarNames('Cottonwood', 'Campground'), false)
  assertEquals(similarNames('Tailwater East', 'Tailwater West'), false)
})

Deno.test(
  'mergeAmenities fills gaps, and takes RIDB reservations and site count',
  () => {
    const osm = {
      ...EMPTY,
      tents: false,
      capacity: 50,
      reservation: 'no',
      operator: 'USACE',
    }
    assertEquals(
      mergeAmenities(osm, {
        tents: true,
        hookups: true,
        capacity: 76,
        reservation: 'yes',
        reservation_url: 'https://www.recreation.gov/camping/campgrounds/1',
        operator: 'US Army Corps of Engineers',
        showers: undefined,
      }),
      {
        ...EMPTY,
        tents: false,
        hookups: true,
        capacity: 76,
        reservation: 'yes',
        reservation_url: 'https://www.recreation.gov/camping/campgrounds/1',
        operator: 'USACE',
      },
    )
  },
)

Deno.test('mergeRidb merges a RIDB campground into the OSM one nearby', () => {
  const osm = [
    osmCamp('node/1', 'Cottonwood Campground', 42.8586),
    {
      ...osmCamp('way/2', 'Lewis and Clark Lake', 42.86),
      kind: 'attraction' as const,
    },
  ]
  const result = mergeRidb(
    osm,
    new Set(),
    [ridbCamp('233467', 'Cottonwood (NE)', 42.8586 + 300 * M)],
    () => 'way/2',
    EMPTY,
  )
  assertEquals(result.matched, 1)
  assertEquals(result.added, 0)
  assertEquals(result.places.length, 2)
  const [camp, lake] = result.places
  assertEquals(lake, osm[1])
  assertEquals(camp.source, undefined)
  assertEquals(camp.source_id, 'node/1')
  assertEquals(camp.name, 'Cottonwood Campground')
  assertEquals(camp.parent_source_id, 'relation/1')
  assertEquals(camp.tags.tourism, 'camp_site')
  assertEquals(camp.tags.ridb, ridbCamp('233467', 'x', 0).details)
  assertEquals(camp.tags.amenities, {
    ...EMPTY,
    tents: true,
    hookups: true,
    capacity: 76,
    reservation: 'yes',
    reservation_url: 'https://www.recreation.gov/camping/campgrounds/233467',
    operator: 'US Army Corps of Engineers',
  })
})

Deno.test('mergeRidb adds a RIDB campground OSM lacks, under its park', () => {
  const osm = [
    osmCamp('node/1', 'Cottonwood Campground', 42.8586),
    // The same name, but too far away.
    osmCamp('node/3', 'Nebraska Tailwaters', 42.8),
  ]
  const result = mergeRidb(
    osm,
    new Set(),
    [
      ridbCamp(
        '233561',
        'NEBRASKA TAILWATERS',
        42.8 + (RIDB_MATCH_RADIUS_M + 50) * M,
      ),
      // Near Cottonwood, but another name.
      ridbCamp('10290016', 'Gavins Point Overlook', 42.8586 + 10 * M),
    ],
    (point) => (point.lat > 42.85 ? 'way/2' : null),
    EMPTY,
  )
  assertEquals([result.matched, result.added], [0, 2])
  const added = result.places.slice(2)
  assertEquals(
    added.map((p) => [p.source, p.source_id, p.parent_source_id]),
    [
      ['ridb', '233561', null],
      ['ridb', '10290016', 'way/2'],
    ],
  )
  assertEquals(added[0], {
    source: 'ridb',
    source_id: '233561',
    name: 'NEBRASKA TAILWATERS',
    kind: 'campground',
    category: 'tourism=camp_site',
    lat: 42.8 + (RIDB_MATCH_RADIUS_M + 50) * M,
    lng: -97.48,
    wikidata: null,
    tags: {
      amenities: {
        ...EMPTY,
        tents: true,
        hookups: true,
        capacity: 76,
        reservation: 'yes',
        reservation_url:
          'https://www.recreation.gov/camping/campgrounds/233561',
        operator: 'US Army Corps of Engineers',
      },
      ridb: ridbCamp('233561', 'x', 0).details,
    },
    parent_source_id: null,
  })
})

Deno.test('mergeRidb names an unnamed OSM campground after RIDB', () => {
  const osm = [
    osmCamp('way/5', 'Campground at Lewis and Clark Lake', 42.8586),
    osmCamp('way/6', 'Campground', 42.8586 + 1000 * M),
  ]
  const result = mergeRidb(
    osm,
    new Set(['way/5', 'way/6']),
    [
      ridbCamp('233467', 'Cottonwood (NE)', 42.8586 + 100 * M),
      ridbCamp('233468', 'Far Camp', 42.8586 + 1500 * M),
    ],
    () => null,
    EMPTY,
  )
  assertEquals(
    result.places.map((p) => p.name),
    ['Cottonwood (NE)', 'Campground', 'Far Camp'],
  )
  assertEquals([result.matched, result.added], [1, 1])
})

Deno.test('mergeRidb pairs each campground once, closest first', () => {
  const osm = [
    osmCamp('node/1', 'Tailwater Campground', 42.8586),
    osmCamp('node/2', 'Tailwater', 42.8586 + 200 * M),
  ]
  const result = mergeRidb(
    osm,
    new Set(),
    [
      ridbCamp('1', 'TAILWATER', 42.8586 + 150 * M),
      ridbCamp('2', 'TAILWATER', 42.8586 + 10 * M),
    ],
    () => null,
    EMPTY,
  )
  assertEquals([result.matched, result.added], [2, 0])
  assertEquals(
    result.places.map(
      (p) => (p.tags.ridb as { facility_id: string }).facility_id,
    ),
    ['2', '1'],
  )
})
