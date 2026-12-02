import { assertAlmostEquals, assertEquals } from '@std/assert'
import {
  AMENITY_BONUS,
  type CampgroundAmenities,
  parseAmenities,
} from '../_shared/places/mod.ts'
import {
  amenities,
  osmUrl,
  placeImage,
  placeScore,
  placeWebsite,
  rankingTiles,
  ridbDetails,
  shapePlaces,
  shapeSuggestions,
  wikipediaUrl,
} from './shape.ts'
import type { PlaceRow, TileStatus } from './store.ts'

const A = '43.5_-98.5'
const B = '43.5_-98.0' // A's eastern neighbour
const FAR = '40.0_-75.0'

let nextId = 1
function row(fields: Partial<PlaceRow> = {}): PlaceRow {
  const id = fields.id ?? nextId++
  return {
    id,
    source: 'osm',
    source_id: `node/${id}`,
    wikidata: null,
    name: `Place ${id}`,
    kind: 'attraction',
    category: 'tourism=museum',
    lat: 43.7,
    lng: -98.2,
    tile_key: A,
    tags: {},
    image_file: null,
    image_credit: null,
    image_license: null,
    score: 1,
    parent_place_id: null,
    parent_score: null,
    parent_name: null,
    ...fields,
  }
}

const statuses = (entries: Record<string, TileStatus>) =>
  new Map(Object.entries(entries))

Deno.test("a failed tile's places are suggested, and it stays failed", () => {
  const camp = row({ tile_key: FAR, source: 'ridb', kind: 'campground' })
  const result = shapeSuggestions(
    [FAR],
    statuses({ [FAR]: 'failed' }),
    [camp],
    new Set([FAR]),
  )
  assertEquals(
    result.places.map((p) => p.id),
    [camp.id],
  )
  assertEquals([result.failed, result.scoring], [[FAR], []])
})

Deno.test('rankingTiles is each tile and its neighbours, once', () => {
  const keys = rankingTiles([A, B])
  assertEquals(keys.length, 12)
  assertEquals(new Set(keys).size, 12)
  assertEquals(keys.includes('43.0_-99.0') && keys.includes('44.0_-97.5'), true)
  assertEquals(rankingTiles([]), [])
})

Deno.test('sorts tiles into done, pending and failed', () => {
  const result = shapeSuggestions(
    [A, B, FAR, '0.0_0.0', '0.5_0.0'],
    statuses({
      [A]: 'done',
      [B]: 'fetching',
      [FAR]: 'failed',
      '0.0_0.0': 'pending',
    }),
    [],
  )
  // A tile missing from statuses was queued by a concurrent request.
  assertEquals(result, {
    places: [],
    pending: [B, '0.0_0.0', '0.5_0.0'],
    failed: [FAR],
    scoring: [],
  })
})

Deno.test(
  'lists done tiles still being scored, with their scored places',
  () => {
    const result = shapeSuggestions(
      [A, B, FAR],
      statuses({ [A]: 'done', [B]: 'done', [FAR]: 'pending' }),
      [row({ score: 1 })],
      new Set([A, FAR]),
    )
    // FAR isn't done, so it's only pending.
    assertEquals(result.scoring, [A])
    assertEquals(result.pending, [FAR])
    assertEquals(result.places.length, 1)
  },
)

Deno.test(
  'ranks by local percentile, using neighbours only for ranking',
  () => {
    const low = row({ score: 1 })
    const high = row({ score: 3 })
    const neighbour = row({ score: 2, tile_key: B, lng: -97.9 })
    const result = shapeSuggestions([A], statuses({ [A]: 'done' }), [
      low,
      neighbour,
      high,
    ])
    assertEquals(
      result.places.map((p) => [p.id, p.percentile]),
      [
        [high.id, 1],
        [low.id, 0],
      ],
    )
  },
)

Deno.test('ties on percentile are broken by score, then id', () => {
  // Alone in their (far apart) neighbourhoods, both are the best around.
  const a = row({ score: 1 })
  const b = row({ score: 5, tile_key: FAR })
  const c = row({ score: 1, tile_key: '0.0_0.0' })
  const result = shapeSuggestions(
    [A, FAR, '0.0_0.0'],
    statuses({ [A]: 'done', [FAR]: 'done', '0.0_0.0': 'done' }),
    [c, a, b],
  )
  assertEquals(
    result.places.map((p) => p.id),
    [b.id, a.id, c.id],
  )
})

Deno.test('hides children whose parent is suggested too', () => {
  const park = row({ score: 4, name: 'Lost Island Theme Park' })
  const ride = row({ score: 2, parent_place_id: park.id })
  const orphan = row({ score: 3, parent_place_id: 999_999 })
  // The parent is only in a neighbouring tile, so it isn't suggested.
  const outside = row({ score: 5, tile_key: B })
  const inOutside = row({ score: 2, parent_place_id: outside.id })
  // A neighbouring tile's child of a neighbouring parent isn't ranked.
  const besideOutside = row({
    score: 100,
    tile_key: B,
    parent_place_id: outside.id,
  })
  const result = shapeSuggestions([A], statuses({ [A]: 'done' }), [
    park,
    ride,
    orphan,
    outside,
    inOutside,
    besideOutside,
  ])
  // Ranked among 2, 3, 4 and 5 (the neighbouring parent).
  assertEquals(
    result.places.map((p) => [p.name, p.percentile]),
    [
      [park.name, 2 / 3],
      [orphan.name, 1 / 3],
      [inOutside.name, 0],
    ],
  )
})

Deno.test('shapes each place for the client', () => {
  const place = row({
    id: 42,
    source_id: 'way/42',
    wikidata: 'Q1048837',
    name: 'Corn Palace',
    category: 'tourism=attraction',
    lat: 43.714,
    lng: -98.0298,
    score: 5.1,
    tags: { wikipedia: 'en:Corn Palace', website: 'https://cornpalace.com' },
    image_file: 'Corn Palace (2019).jpg',
    image_credit: 'Jane Doe',
    image_license: 'CC BY-SA 4.0',
  })
  const [suggestion] = shapeSuggestions([A], statuses({ [A]: 'done' }), [
    place,
  ]).places
  assertEquals(suggestion, {
    id: 42,
    name: 'Corn Palace',
    kind: 'attraction',
    category: 'tourism=attraction',
    lat: 43.714,
    lng: -98.0298,
    tile_key: A,
    score: 5.1,
    percentile: 1,
    image: {
      thumbnail_url:
        'https://commons.wikimedia.org/wiki/Special:FilePath/Corn_Palace_(2019).jpg?width=320',
      marker_url:
        'https://commons.wikimedia.org/wiki/Special:FilePath/Corn_Palace_(2019).jpg?width=120',
      page_url:
        'https://commons.wikimedia.org/wiki/File:Corn_Palace_(2019).jpg',
      credit: 'Jane Doe',
      license: 'CC BY-SA 4.0',
    },
    wikipedia_url: 'https://en.wikipedia.org/wiki/Corn_Palace',
    osm_url: 'https://www.openstreetmap.org/way/42',
    ridb_url: null,
    amenities: null,
    parent_name: null,
    website: 'https://cornpalace.com',
    parent_website: null,
  })
})

Deno.test('campgrounds come with their amenities', () => {
  const camp = row({
    kind: 'campground',
    category: 'tourism=camp_site',
    tags: null,
  })
  const [suggestion] = shapeSuggestions([A], statuses({ [A]: 'done' }), [
    camp,
  ]).places
  assertEquals(suggestion.amenities?.tents, null)
  assertEquals(suggestion.parent_name, null)
  assertEquals(suggestion.wikipedia_url, null)
  assertEquals(suggestion.image, null)
})

Deno.test("a place comes with its parent's name", () => {
  const camp = row({
    kind: 'campground',
    category: 'tourism=camp_site',
    parent_place_id: 999,
    parent_name: ' Custer State Park ',
  })
  const blank = row({ parent_place_id: 998, parent_name: ' ' })
  const { places } = shapeSuggestions([A], statuses({ [A]: 'done' }), [
    camp,
    blank,
  ])
  const byId = new Map(places.map((p) => [p.id, p]))
  assertEquals(byId.get(camp.id)?.parent_name, 'Custer State Park')
  assertEquals(byId.get(blank.id)?.parent_name, null)
})

Deno.test('a campground without a website gets its park’s', () => {
  const camp = (fields: Partial<PlaceRow>) =>
    row({
      kind: 'campground',
      category: 'tourism=camp_site',
      parent_place_id: 999,
      ...fields,
    })
  const shaped = (fields: Partial<PlaceRow>) =>
    shapeSuggestions([A], statuses({ [A]: 'done' }), [camp(fields)]).places[0]
  // The park's OSM tags first, then its Wikidata website.
  const both = shaped({
    parent_website_tags: {
      website: 'mailto:park@example.org',
      url: 'https://park.example.org',
    },
    parent_wikidata_website: 'https://wikidata.example.org',
  })
  assertEquals(both.website, null)
  assertEquals(both.parent_website, 'https://park.example.org')
  assertEquals(
    shaped({
      parent_website_tags: {},
      parent_wikidata_website: ' https://southcarolinaparks.com/devils-fork ',
    }).parent_website,
    'https://southcarolinaparks.com/devils-fork',
  )
  const none = shaped({
    parent_website_tags: null,
    parent_wikidata_website: 'javascript:alert(1)',
  })
  assertEquals(none.parent_website, null)
  assertEquals(shaped({}).parent_website, null) // an older row
})

Deno.test('placeWebsite: OSM or RIDB first, then Wikidata', () => {
  const attraction = (fields: Partial<PlaceRow>) =>
    placeWebsite(row({ category: 'tourism=museum', ...fields }))
  assertEquals(
    attraction({
      tags: { 'contact:website': 'https://museum.example.org', fee: 5 },
      wikidata_website: 'https://wikidata.example.org',
    }),
    'https://museum.example.org',
  )
  assertEquals(
    attraction({
      tags: null,
      wikidata_website: 'https://wikidata.example.org',
    }),
    'https://wikidata.example.org',
  )
  assertEquals(attraction({ tags: { website: 'ftp://x' } }), null)
  const camp = (fields: Partial<PlaceRow>) =>
    placeWebsite(
      row({ kind: 'campground', category: 'tourism=camp_site', ...fields }),
    )
  // A campground's stored amenities, which RIDB may have filled.
  assertEquals(
    camp({
      tags: {
        amenities: { website: 'https://ridb.example.org' },
        website: 'https://osm.example.org',
      },
    }),
    'https://ridb.example.org',
  )
  assertEquals(
    camp({ tags: { url: 'https://osm.example.org' } }),
    'https://osm.example.org',
  )
  assertEquals(
    camp({ tags: {}, wikidata_website: 'http://camp.example.org' }),
    'http://camp.example.org',
  )
})

Deno.test('placeImage strips a File: prefix and skips blank names', () => {
  assertEquals(
    placeImage(row({ image_file: 'File:A b/c.jpg' }))?.page_url,
    'https://commons.wikimedia.org/wiki/File:A_b%2Fc.jpg',
  )
  assertEquals(placeImage(row({ image_file: '  ' })), null)
})

const RIDB_URL = 'https://www.recreation.gov/camping/campgrounds/233467'
const RIDB_PHOTO =
  'https://cdn.recreation.gov/public/2019/11/30/16/44/233467_700.webp'

Deno.test(
  'a federal campground links to Recreation.gov, with its photo',
  () => {
    const camp = row({
      source: 'ridb',
      source_id: '233467',
      kind: 'campground',
      category: 'tourism=camp_site',
      tags: {
        ridb: {
          facility_id: '233467',
          url: RIDB_URL,
          image: { url: RIDB_PHOTO, credit: ' USACE ', title: 'Kayaking' },
        },
      },
    })
    const [suggestion] = shapeSuggestions([A], statuses({ [A]: 'done' }), [
      camp,
    ]).places
    assertEquals(suggestion.osm_url, null)
    assertEquals(suggestion.ridb_url, RIDB_URL)
    assertEquals(suggestion.image, {
      thumbnail_url: RIDB_PHOTO,
      marker_url: RIDB_PHOTO,
      page_url: RIDB_URL,
      credit: 'USACE',
      license: null,
    })
    // A Commons photo, when the place has one, comes first.
    assertEquals(
      placeImage({ ...camp, image_file: 'Lake.jpg' })?.page_url,
      'https://commons.wikimedia.org/wiki/File:Lake.jpg',
    )
  },
)

Deno.test('ridbDetails ignores what it cannot use', () => {
  assertEquals(ridbDetails({}), null)
  assertEquals(ridbDetails({ ridb: 'yes' }), null)
  assertEquals(ridbDetails({ ridb: null }), null)
  assertEquals(ridbDetails({ ridb: { url: 'javascript:alert(1)' } }), null)
  assertEquals(ridbDetails({ ridb: { url: RIDB_URL } }), {
    url: RIDB_URL,
    image: null,
  })
  assertEquals(
    ridbDetails({
      ridb: { url: RIDB_URL, image: { url: 'http://x.test/a.jpg' } },
    }),
    { url: RIDB_URL, image: null },
  )
  assertEquals(
    ridbDetails({
      ridb: { url: RIDB_URL, image: { url: RIDB_PHOTO, credit: 7 } },
    })?.image?.credit,
    null,
  )
})

Deno.test('wikipediaUrl prefers the OSM tag, then Wikidata', () => {
  assertEquals(
    wikipediaUrl('de:Kölner Dom', 'Q4176'),
    'https://de.wikipedia.org/wiki/K%C3%B6lner_Dom',
  )
  assertEquals(
    wikipediaUrl('en:AC/DC', null),
    'https://en.wikipedia.org/wiki/AC/DC',
  )
  assertEquals(
    wikipediaUrl('Corn Palace', 'Q1048837'),
    'https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/Q1048837',
  )
  assertEquals(wikipediaUrl(undefined, 'not a qid'), null)
  assertEquals(wikipediaUrl(undefined, null), null)
})

Deno.test('osmUrl links OSM elements only', () => {
  assertEquals(
    osmUrl({ source: 'osm', source_id: 'relation/7' }),
    'https://www.openstreetmap.org/relation/7',
  )
  assertEquals(osmUrl({ source: 'osm', source_id: 'bogus' }), null)
  assertEquals(osmUrl({ source: 'ridb', source_id: '232447' }), null)
})

Deno.test('amenities reads campground tags', () => {
  assertEquals(
    amenities('tourism=camp_site', {
      tents: 'yes',
      caravans: 'no',
      motorhome: 'yes',
      power_supply: 'cee_blue',
      shower: 'hot',
      toilets: 'yes',
      drinking_water: 'no',
      fee: '25 USD',
      reservation: 'required',
      reservation_url: null,
      capacity: '42',
      'contact:website': 'https://example.com/camp',
    }),
    {
      tents: true,
      rvs: false,
      hookups: true,
      drinking_water: false,
      dump_station: null,
      showers: true,
      toilets: true,
      fee: true,
      fee_amount: '25 USD',
      reservation: 'required',
      reservation_url: null,
      capacity: 42,
      website: 'https://example.com/camp',
      phone: null,
      operator: null,
      ownership: null,
    },
  )
  const unknown = amenities('tourism=caravan_site', {
    capacity: 'lots',
    website: 'javascript:alert(1)',
    reservation: ' ',
  })
  assertEquals(unknown, {
    ...parseAmenities('tourism=camp_site', {}),
    rvs: true, // a caravan site takes RVs unless tagged otherwise
  })
  assertEquals(amenities('tourism=camp_site', { motorhome: 'yes' }).rvs, true)
  assertEquals(amenities('tourism=camp_site', {}).rvs, null)
})

Deno.test('amenities prefers what the fill worker stored', () => {
  const stored: CampgroundAmenities = {
    ...parseAmenities('tourism=camp_site', {}),
    tents: true,
    ownership: 'public',
  }
  // The raw tags disagree: the stored object wins.
  assertEquals(
    amenities('tourism=camp_site', { tents: 'no', amenities: stored }),
    stored,
  )
  // Fields missing from an older stored object are unknown.
  assertEquals(
    amenities('tourism=camp_site', { amenities: { showers: true } }),
    { ...parseAmenities('tourism=camp_site', {}), showers: true },
  )
  // Not an object: read the raw tags, ignoring values that aren't text.
  assertEquals(
    amenities('tourism=camp_site', { amenities: 'x', shower: 'yes', fee: 5 }),
    { ...parseAmenities('tourism=camp_site', {}), showers: true },
  )
})

Deno.test('placeScore: a campground builds on its park', () => {
  assertEquals(placeScore(row({ score: 2, parent_score: 9 })), 2)
  const camp = (fields: Partial<PlaceRow>) =>
    row({
      kind: 'campground',
      category: 'tourism=camp_site',
      score: 0,
      ...fields,
    })
  assertEquals(placeScore(camp({ parent_score: 3.5 })), 3.5)
  assertEquals(placeScore(camp({ parent_score: null })), 0)
  const amenities = parseAmenities('tourism=camp_site', {
    tents: 'yes',
    caravans: 'yes',
    power_supply: 'yes',
    drinking_water: 'yes',
    sanitary_dump_station: 'no',
    shower: 'yes',
    toilets: 'yes',
    fee: 'yes',
    reservation: 'no',
    capacity: '10',
    website: 'https://example.com',
  })
  assertAlmostEquals(
    placeScore(camp({ parent_score: 2, tags: { amenities } })),
    2 + AMENITY_BONUS,
  )
})

Deno.test('campgrounds are ranked by their park', () => {
  const tiles = statuses({ [A]: 'done' })
  const inPark = row({
    kind: 'campground',
    category: 'tourism=camp_site',
    score: 0,
    parent_place_id: 99,
    parent_score: 4,
  })
  const alone = row({
    kind: 'campground',
    category: 'tourism=camp_site',
    score: 0,
  })
  const { places } = shapeSuggestions([A], tiles, [alone, inPark])
  assertEquals(
    places.map((p) => [p.id, p.score]),
    [
      [inPark.id, 4],
      [alone.id, 0],
    ],
  )
  // The park itself isn't among the campground rows, so nothing hides them.
  assertEquals(places.length, 2)
})

Deno.test('shapePlaces shapes every place, unranked, in order', () => {
  const park = row({ id: 900, tile_key: FAR, score: 9 })
  const ride = row({ id: 901, parent_place_id: 900, parent_name: 'The Park' })
  const places = shapePlaces([ride, park])
  assertEquals(
    places.map((p) => [p.id, p.percentile, p.parent_name]),
    [
      [901, 0, 'The Park'],
      [900, 0, null],
    ],
  )
})
