// Ranked places along a trip for signed-in users (requirements §9,
// Discovery), from our own places cache. Never calls a third-party API: tiles
// that aren't cached yet are queued for the fill workers.
//
//   { tiles: string[] (at most MAX_TILES), kind: 'attraction' | 'campground' }
//   → { places: Suggestion[], pending: string[], failed: string[],
//       scoring: string[] }
//
//   { place_ids: number[] (at most MAX_PLACE_IDS) } → { places: Suggestion[] }
//   The details of those places (either kind, scored or not), shaped the same
//   way but unranked: what the map shows for a stop added from a suggestion.
//
// Tiles never asked for before are queued as 'pending' (once, even when many
// users ask at the same time). Existing tiles are left alone, so a 'done' tile
// is never downgraded: the fill worker refreshes old 'done' tiles itself, and
// they keep answering meanwhile. Places come from 'done' and 'failed' tiles
// (a failed tile may have RIDB's campgrounds, or a failed refresh's old
// places), ranked by local percentile among the places in each tile and its
// neighbours; child places whose parent is also suggested are left out. Done tiles whose places
// aren't all scored yet are listed in `scoring` (their scored places are
// still returned). The client asks again for `pending` and `scoring` tiles
// later.
import type { SupabaseClient } from '@supabase/supabase-js'
import { adminClient } from '../_shared/admin.ts'
import { requireUser } from '../_shared/auth.ts'
import { handle, HttpError, json } from '../_shared/http.ts'
import type { PlaceKind } from '../_shared/places/mod.ts'
import { parseSuggestionsRequest } from './request.ts'
import { rankingTiles, shapePlaces, shapeSuggestions } from './shape.ts'
import {
  loadPlaces,
  loadPlacesById,
  loadScoringTiles,
  type PlaceRow,
  queueTiles,
  type TileStatus,
} from './store.ts'

export interface Deps {
  queue?: (tiles: string[]) => Promise<Map<string, TileStatus>>
  load?: (
    supabase: SupabaseClient,
    tiles: string[],
    kind: PlaceKind,
  ) => Promise<PlaceRow[]>
  scoring?: (
    supabase: SupabaseClient,
    tiles: string[],
    kind: PlaceKind,
  ) => Promise<Set<string>>
  byId?: (supabase: SupabaseClient, ids: number[]) => Promise<PlaceRow[]>
}

export function createHandler({
  queue = (tiles) => queueTiles(adminClient(), tiles),
  load = loadPlaces,
  scoring = loadScoringTiles,
  byId = loadPlacesById,
}: Deps = {}) {
  return handle(async (req) => {
    const { supabase } = await requireUser(req)
    if (req.method !== 'POST') {
      throw new HttpError(405, 'Use POST')
    }
    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new HttpError(400, 'Body must be JSON')
    }
    const request = parseSuggestionsRequest(body)
    if ('place_ids' in request) {
      const places = shapePlaces(await byId(supabase, request.place_ids))
      console.log(
        `suggestions: ${request.place_ids.length} place ids, ` +
          `${places.length} places`,
      )
      return json({ places })
    }
    const { tiles, kind } = request

    const statuses = await queue(tiles)
    // Failed tiles can have places too (RIDB's, when Overpass failed).
    const done = tiles.filter((tile) => statuses.get(tile) === 'done')
    const answered = tiles.filter((tile) =>
      ['done', 'failed'].includes(statuses.get(tile) ?? ''),
    )
    const [rows, scoringTiles] = await Promise.all([
      load(supabase, rankingTiles(answered), kind),
      scoring(supabase, done, kind),
    ])
    const response = shapeSuggestions(tiles, statuses, rows, scoringTiles)

    console.log(
      `suggestions: ${tiles.length} ${kind} tiles, ${done.length} done, ` +
        `${response.pending.length} pending, ${response.failed.length} failed, ` +
        `${response.scoring.length} scoring, ` +
        `${response.places.length} places`,
    )
    return json(response)
  })
}

export const handler = createHandler()

export default { fetch: handler }
