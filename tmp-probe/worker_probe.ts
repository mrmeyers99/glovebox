// TEMPORARY: one worker run's Overpass budget on real tiles, no database.
import { contactUserAgent } from '../supabase/functions/_shared/user_agent.ts'
import { placesForTile, RUN_BUDGET_MS, START_BEFORE_MS } from '../supabase/functions/places-worker/index.ts'
import { buildQuery, fetchOverpass } from '../supabase/functions/places-worker/overpass.ts'
import { tileBounds } from '../supabase/functions/places-worker/tiles.ts'

const started = Date.now()
const deadline = started + RUN_BUDGET_MS
for (const tile of Deno.args) {
  if (Date.now() - started >= START_BEFORE_MS) {
    console.log(`${tile}: not started (next run)`)
    continue
  }
  const t0 = Date.now()
  try {
    const bounds = tileBounds(tile)
    const elements = await fetchOverpass(buildQuery(bounds), { userAgent: contactUserAgent(), deadline })
    const camps = placesForTile(elements, bounds).filter((p) => p.kind === 'campground')
    console.log(`${tile}: ok in ${(Date.now() - t0) / 1000}s, ${camps.length} campgrounds: ${camps.map((c) => c.name).join(', ')}`)
  } catch (e) {
    console.log(`${tile}: failed in ${(Date.now() - t0) / 1000}s: ${e}`)
  }
}
