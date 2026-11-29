// The place_tiles queue and places table, through the service-role client.
// Shared cache data, not trip data (see _shared/admin.ts).
import type { SupabaseClient } from '@supabase/supabase-js'
import { adminClient } from '../_shared/admin.ts'
import type { CampgroundAmenities, PlaceKind } from '../_shared/places/mod.ts'
import type { RidbDetails } from './ridb.ts'

export type PlaceSource = 'osm' | 'ridb'

export interface ClaimedTile {
  tile_key: string
  /** Including this one. */
  attempts: number
}

/** One place for public.store_place_tile(). */
export interface StoredPlace {
  /** 'osm' when left out. */
  source?: PlaceSource
  /** OSM: 'node/123'; RIDB: the facility id. */
  source_id: string
  name: string
  kind: PlaceKind
  category: string
  lat: number
  lng: number
  wikidata: string | null
  /**
   * OSM tags; a campground's also hold `amenities`, and `ridb` when RIDB
   * has it.
   */
  tags: Record<string, string | CampgroundAmenities | RidbDetails>
  /** The parent's OSM id. */
  parent_source_id: string | null
}

export interface TileStore {
  /** Claims up to `limit` due tiles (marks them 'fetching'). */
  claim(limit: number): Promise<ClaimedTile[]>
  /**
   * Replaces the tile's places from `sources` (others are kept) and marks it
   * 'done', unless `done` is false (RIDB alone, when Overpass failed: the
   * tile is then marked failed). Returns the count.
   */
  store(
    tileKey: string,
    places: StoredPlace[],
    sources: readonly PlaceSource[],
    done?: boolean,
  ): Promise<number>
  /** Marks the tile 'failed', to retry at `retryAt`, if it's still being fetched. */
  fail(tileKey: string, error: string, retryAt: Date): Promise<void>
  /** Pauses the worker (worker_pauses) until `until`. */
  pause(until: Date, reason: string): Promise<void>
}

export function supabaseTileStore(
  client: () => SupabaseClient = adminClient,
): TileStore {
  return {
    async claim(limit) {
      const { data, error } = await client().rpc('claim_place_tiles', {
        p_limit: limit,
      })
      if (error) throw error
      return (data ?? []) as ClaimedTile[]
    },
    async store(tileKey, places, sources, done = true) {
      const { data, error } = await client().rpc('store_place_tile', {
        p_tile_key: tileKey,
        p_places: places,
        p_sources: sources,
        p_done: done,
      })
      if (error) throw error
      return Number(data)
    },
    async fail(tileKey, message, retryAt) {
      const { error } = await client()
        .from('place_tiles')
        .update({
          status: 'failed',
          error: message,
          next_attempt_at: retryAt.toISOString(),
        })
        .eq('tile_key', tileKey)
        // A run that outlived its lease must not undo a newer claim's result.
        .eq('status', 'fetching')
      if (error) throw error
    },
    async pause(until, reason) {
      const { error } = await client().from('worker_pauses').upsert({
        worker: 'places-worker',
        paused_until: until.toISOString(),
        reason,
      })
      if (error) throw error
    },
  }
}
