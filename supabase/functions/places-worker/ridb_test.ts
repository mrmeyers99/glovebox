// The fixtures are trimmed copies of real RIDB answers (Lewis and Clark Lake,
// tile 42.5_-97.5), with one made-up facility outside the tile.
import { assertEquals, assertRejects } from '@std/assert'
import {
  campgroundFacilities,
  campsiteAmenities,
  displayName,
  fetchRidbCampgrounds,
  MAX_SITE_PAGES,
  PAGE_LIMIT,
  pickImage,
  recreationGovUrl,
  type RidbCampsite,
  RidbError,
  type RidbFacility,
  searchCircle,
  toCampground,
} from './ridb.ts'
import { tileBounds } from './tiles.ts'
import facilities from './testdata/ridb_facilities.json' with { type: 'json' }
import campsites from './testdata/ridb_campsites.json' with { type: 'json' }

const bounds = tileBounds('42.5_-97.5')
const records = facilities.RECDATA as RidbFacility[]
const sites = campsites.RECDATA as RidbCampsite[]

Deno.test('searchCircle covers the whole tile', () => {
  const circle = searchCircle(bounds)
  assertEquals(
    { lat: circle.lat, lng: circle.lng },
    { lat: 42.75, lng: -97.25 },
  )
  // Half the diagonal is about 33 km (21 miles).
  assertEquals(circle.radiusMiles, 23)
})

Deno.test(
  'campgroundFacilities keeps campgrounds in the tile, not day-use areas',
  () => {
    assertEquals(
      campgroundFacilities(records, bounds).map((f) => f.FacilityID),
      ['233467', '10074384'],
    )
    const odd: RidbFacility[] = [
      {
        FacilityID: '1',
        FacilityName: 'No Place',
        FacilityTypeDescription: 'Campground',
      },
      {
        FacilityID: '2',
        FacilityName: 'Closed Camp',
        FacilityTypeDescription: 'Campground',
        FacilityLatitude: 42.7,
        FacilityLongitude: -97.2,
        Enabled: false,
      },
      {
        FacilityID: '3',
        FacilityName: 'Zero Camp',
        FacilityTypeDescription: 'Campground',
        FacilityLatitude: '0',
        FacilityLongitude: '0',
      },
      {
        FacilityID: '4',
        FacilityName: 'Text Camp',
        FacilityTypeDescription: 'Campground',
        FacilityLatitude: '42.7',
        FacilityLongitude: '-97.2',
      },
      {
        FacilityID: '5',
        FacilityName: 'OAK GROVE PICNIC AREA',
        FacilityTypeDescription: 'Campground',
        FacilityLatitude: 42.7,
        FacilityLongitude: -97.2,
      },
    ]
    assertEquals(
      campgroundFacilities(odd, bounds).map((f) => f.FacilityID),
      ['4'],
    )
  },
)

Deno.test('campsiteAmenities reads equipment, types and attributes', () => {
  assertEquals(campsiteAmenities(sites), {
    tents: true,
    rvs: true,
    hookups: true,
    drinking_water: true,
    showers: true,
    toilets: true,
    dump_station: true,
    // The management site isn't one to camp on.
    capacity: 2,
  })
  assertEquals(campsiteAmenities([]), {})
})

Deno.test(
  'campsiteAmenities says no only when every site says what it takes',
  () => {
    const tentOnly: RidbCampsite = {
      CampsiteType: 'TENT ONLY NONELECTRIC',
      PERMITTEDEQUIPMENT: [{ EquipmentName: 'Tent' }],
    }
    assertEquals(campsiteAmenities([tentOnly, tentOnly]), {
      tents: true,
      rvs: false,
      hookups: false,
      capacity: 2,
    })
    const unlisted: RidbCampsite = { CampsiteType: 'STANDARD NONELECTRIC' }
    assertEquals(campsiteAmenities([tentOnly, unlisted]), {
      tents: true,
      rvs: null,
      hookups: false,
      capacity: 2,
    })
    const rv: RidbCampsite = {
      CampsiteType: 'RV NONELECTRIC',
      ATTRIBUTES: [
        { AttributeName: 'Full Hookup', AttributeValue: '30' },
        { AttributeName: 'Water Hookup', AttributeValue: 'Y' },
        { AttributeName: 'SHOWERS (SEASONAL)', AttributeValue: 'N/A' },
      ],
    }
    assertEquals(campsiteAmenities([rv]), {
      tents: null,
      rvs: true,
      hookups: true,
      drinking_water: true,
      capacity: 1,
    })
  },
)

Deno.test(
  'campsiteAmenities scales the site count when not all were read',
  () => {
    const site: RidbCampsite = { CampsiteType: 'STANDARD ELECTRIC' }
    const office: RidbCampsite = { CampsiteType: 'MANAGEMENT' }
    const dayUse: RidbCampsite = {
      CampsiteType: 'GROUP SHELTER ELECTRIC',
      TypeOfUse: 'Day',
    }
    assertEquals(
      campsiteAmenities([site, site, site, office], 400).capacity,
      300,
    )
    assertEquals(campsiteAmenities([office, dayUse]), {})
  },
)

Deno.test('pickImage prefers the primary image at a useful size', () => {
  assertEquals(pickImage(records[0].MEDIA), {
    url: 'https://cdn.recreation.gov/public/2019/11/30/16/44/233467_df58ff13-96ae-473f-ab1b-16fe056db000_700.webp',
    credit: 'U.S. Army Corps of Engineers, Gavins Point Project',
    title: 'Kayaking near Cottonwood Campground',
  })
  const sizes = [
    {
      MediaType: 'Image',
      Title: 'Lake',
      URL: 'https://cdn.example/lake_1440.webp',
      Width: 1440,
      IsPrimary: true,
    },
    {
      MediaType: 'Image',
      Title: 'Lake',
      URL: 'https://cdn.example/lake_160.webp',
      Width: 160,
    },
    {
      MediaType: 'Image',
      Title: 'Lake',
      URL: 'https://cdn.example/lake_700.webp',
      Width: 700,
      Credits: ' ',
    },
    { MediaType: 'Video', Title: 'Tour', URL: 'https://cdn.example/tour.mp4' },
    { MediaType: 'Image', Title: 'Bad', URL: 'javascript:alert(1)' },
  ]
  assertEquals(pickImage(sizes), {
    url: 'https://cdn.example/lake_700.webp',
    credit: null,
    title: 'Lake',
  })
  assertEquals(
    pickImage([{ MediaType: 'Image', URL: 'https://cdn.example/tiny.png' }]),
    {
      url: 'https://cdn.example/tiny.png',
      credit: null,
      title: null,
    },
  )
  assertEquals(pickImage([]), null)
  assertEquals(pickImage(), null)
})

Deno.test('displayName title-cases names in capitals', () => {
  assertEquals(
    displayName('COTTONWOOD CAMPGROUND (IA)'),
    'Cottonwood Campground (IA)',
  )
  assertEquals(
    displayName('  BOB  SHETLER RECREATION AREA '),
    'Bob Shetler Recreation Area',
  )
  assertEquals(
    displayName('Lake View Recreation Area (Saylorville)'),
    'Lake View Recreation Area (Saylorville)',
  )
})

Deno.test('toCampground keeps what RIDB knows', () => {
  assertEquals(toCampground(records[0], sites), {
    id: '233467',
    name: 'Cottonwood (NE)',
    lat: 42.8586111,
    lng: -97.4825,
    amenities: {
      tents: true,
      rvs: true,
      hookups: true,
      drinking_water: true,
      showers: true,
      toilets: true,
      dump_station: true,
      capacity: 2,
      reservation: 'yes',
      reservation_url: 'https://www.recreation.gov/camping/campgrounds/233467',
      ownership: 'public',
      phone: '402-667-2546',
      operator: 'US Army Corps of Engineers',
    },
    details: {
      facility_id: '233467',
      url: 'https://www.recreation.gov/camping/campgrounds/233467',
      image: pickImage(records[0].MEDIA),
    },
  })
  assertEquals(toCampground(records[3], []), {
    id: '10074384',
    name: 'Bow Creek Primitive Camping',
    lat: 42.7776,
    lng: -97.1481,
    amenities: {
      reservation: 'no',
      reservation_url: null,
      ownership: 'public',
      website: 'https://www.nps.gov/mnrr/planyourvisit/campgrounds.htm',
      phone: '(605) 665-0209',
      operator: 'National Park Service',
    },
    details: {
      facility_id: '10074384',
      url: 'https://www.recreation.gov/camping/campgrounds/10074384',
      image: pickImage(records[3].MEDIA),
    },
  })
})

Deno.test('toCampground reads a fee and its own reservation link', () => {
  const camp = toCampground(
    {
      FacilityID: '7',
      FacilityName: 'Fee Camp',
      FacilityLatitude: 42.7,
      FacilityLongitude: -97.2,
      FacilityUseFeeDescription: '<p>Sites are $ 18.00 per night.</p>',
      FacilityReservationURL: 'https://example.gov/book',
      Reservable: true,
    },
    [],
  )
  assertEquals(camp?.amenities.fee, true)
  assertEquals(camp?.amenities.fee_amount, '$18.00')
  assertEquals(camp?.amenities.reservation_url, 'https://example.gov/book')
})

Deno.test('toCampground drops a facility with nowhere to camp', () => {
  assertEquals(
    toCampground(records[1], [
      { CampsiteType: 'GROUP SHELTER ELECTRIC', TypeOfUse: 'Day' },
    ]),
    null,
  )
})

Deno.test('recreationGovUrl encodes the id', () => {
  assertEquals(
    recreationGovUrl('a/b'),
    'https://www.recreation.gov/camping/campgrounds/a%2Fb',
  )
})

/** A fake RIDB: routes by path, and records each request. */
function fakeRidb(routes: Record<string, () => Response>) {
  const requests: URL[] = []
  const fetchFn = ((input: string, init?: RequestInit) => {
    const url = new URL(input)
    requests.push(url)
    assertEquals(new Headers(init?.headers).get('apikey'), 'test-key')
    const route = routes[url.pathname.replace('/api/v1/', '')]
    return Promise.resolve(
      route ? route() : new Response('404', { status: 404 }),
    )
  }) as typeof fetch
  return { requests, fetchFn }
}

const options = (fetchFn: typeof fetch) => ({
  apiKey: 'test-key',
  fetchFn,
  deadline: Date.now() + 60_000,
  sleep: () => Promise.resolve(),
})

Deno.test(
  'fetchRidbCampgrounds searches the tile and reads campsites',
  async () => {
    const { requests, fetchFn } = fakeRidb({
      facilities: () => Response.json(facilities),
      'facilities/233467/campsites': () => Response.json(campsites),
      'facilities/10074384/campsites': () => Response.json({ RECDATA: [] }),
    })
    const camps = await fetchRidbCampgrounds(bounds, options(fetchFn))
    assertEquals(
      camps.map((c) => c.name),
      ['Cottonwood (NE)', 'Bow Creek Primitive Camping'],
    )
    const search = requests[0]
    assertEquals(Object.fromEntries(search.searchParams), {
      latitude: '42.75',
      longitude: '-97.25',
      radius: '23',
      full: 'true',
      limit: String(PAGE_LIMIT),
      offset: '0',
    })
    assertEquals(requests.length, 3)
  },
)

Deno.test(
  'fetchRidbCampgrounds reads further pages, up to a limit',
  async () => {
    const page = (n: number) => ({
      METADATA: { RESULTS: { TOTAL_COUNT: 1000 } },
      RECDATA: Array.from({ length: n }, () => ({
        CampsiteType: 'STANDARD ELECTRIC',
      })),
    })
    const { requests, fetchFn } = fakeRidb({
      facilities: () => Response.json({ RECDATA: [records[0]] }),
      'facilities/233467/campsites': () => Response.json(page(PAGE_LIMIT)),
    })
    const [camp] = await fetchRidbCampgrounds(bounds, options(fetchFn))
    assertEquals(requests.length, 1 + MAX_SITE_PAGES)
    assertEquals(
      requests.at(-1)?.searchParams.get('offset'),
      String((MAX_SITE_PAGES - 1) * PAGE_LIMIT),
    )
    assertEquals(camp.amenities.capacity, 1000)
  },
)

Deno.test('fetchRidbCampgrounds retries one 429', async () => {
  let calls = 0
  const waits: number[] = []
  const { fetchFn } = fakeRidb({
    facilities: () =>
      ++calls === 1
        ? new Response('slow down', {
            status: 429,
            headers: { 'retry-after': '2' },
          })
        : Response.json({ RECDATA: [] }),
  })
  const camps = await fetchRidbCampgrounds(bounds, {
    ...options(fetchFn),
    sleep: (ms) => {
      waits.push(ms)
      return Promise.resolve()
    },
  })
  assertEquals(camps, [])
  assertEquals(waits, [2000])
})

Deno.test('fetchRidbCampgrounds throws RidbError when RIDB fails', async () => {
  const fail = async (
    reply: () => Response | Promise<Response>,
    message: string,
  ) => {
    const fetchFn = (() =>
      Promise.resolve().then(reply)) as unknown as typeof fetch
    await assertRejects(
      () => fetchRidbCampgrounds(bounds, options(fetchFn)),
      RidbError,
      message,
    )
  }
  await fail(() => new Response('no', { status: 401 }), 'RIDB: HTTP 401')
  await fail(
    () => new Response('no', { status: 429, headers: { 'retry-after': '60' } }),
    'RIDB: HTTP 429',
  )
  await fail(() => new Response('no', { status: 429 }), 'RIDB: HTTP 429')
  await fail(() => Response.json({ error: 'odd' }), 'no RECDATA')
  await fail(
    () => Promise.reject(new TypeError('network down')),
    'RIDB: network down',
  )
  await fail(() => Promise.reject('boom'), 'RIDB: boom')
  const late = { ...options(fakeRidb({}).fetchFn), deadline: 0 }
  await assertRejects(
    () => fetchRidbCampgrounds(bounds, late),
    RidbError,
    'out of time',
  )
})
