-- Federal campgrounds from Recreation.gov's RIDB (issue #68): the tile fill
-- worker now stores places from more than one source.
--
-- Each place in p_places may give a source ('osm', the default, or 'ridb').
-- p_sources lists the sources this fill fetched: the tile's stored places of
-- those sources that it no longer returns are deleted, and places of other
-- sources are kept. The worker leaves 'ridb' out when RIDB couldn't be asked
-- (no API key, or RIDB failed), so a failed RIDB request doesn't wipe the
-- tile's federal campgrounds.
--
-- Parents are still found by OSM id: a campground's parent is an OSM park.
drop function public.store_place_tile(text, jsonb);

create function public.store_place_tile(
  p_tile_key text,
  p_places jsonb,
  p_sources public.place_source[] default '{osm}'
)
returns integer
language plpgsql volatile
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform 1 from public.place_tiles where tile_key = p_tile_key for update;
  if not found then
    raise exception 'unknown tile %', p_tile_key using errcode = 'no_data_found';
  end if;

  create temporary table tile_places on commit drop as
  select coalesce(e.source, 'osm') as source, e.source_id, e.name, e.kind,
         e.category, e.lat, e.lng, e.wikidata, e.tags, e.parent_source_id
    from jsonb_to_recordset(coalesce(p_places, '[]')) as e(
      source public.place_source, source_id text, name text,
      kind public.place_kind, category text, lat double precision,
      lng double precision, wikidata text, tags jsonb, parent_source_id text)
   where public.place_tile_key(e.lat, e.lng) = p_tile_key;

  insert into public.places as p
    (source, source_id, wikidata, name, kind, category, location, tags, fetched_at)
  select e.source, e.source_id, e.wikidata, e.name, e.kind, e.category,
         extensions.st_setsrid(extensions.st_makepoint(e.lng, e.lat), 4326)::extensions.geography,
         coalesce(e.tags, '{}'), now()
    from tile_places e
  on conflict (source, source_id) do update
     set wikidata = excluded.wikidata,
         name = excluded.name,
         kind = excluded.kind,
         category = excluded.category,
         location = excluded.location,
         tags = excluded.tags,
         fetched_at = excluded.fetched_at,
         enriched_at = case when p.wikidata is distinct from excluded.wikidata
                            then null else p.enriched_at end;
  get diagnostics v_count = row_count;

  -- Parents: found by OSM id, in this tile or an already-stored neighbour.
  update public.places c
     set parent_place_id = par.id
    from tile_places e
    left join public.places par
      on par.source = 'osm' and par.source_id = e.parent_source_id
   where c.source = e.source and c.source_id = e.source_id
     and c.parent_place_id is distinct from par.id;

  delete from public.places p
   where p.tile_key = p_tile_key
     and p.source = any (p_sources)
     and not exists (select 1 from tile_places e
                      where e.source = p.source and e.source_id = p.source_id);

  update public.place_tiles
     set status = 'done', fetched_at = now(), error = null, attempts = 0,
         next_attempt_at = null
   where tile_key = p_tile_key;

  drop table tile_places;
  return v_count;
end
$$;

revoke all on function public.store_place_tile(text, jsonb, public.place_source[])
  from public, anon, authenticated;
grant execute on function public.store_place_tile(text, jsonb, public.place_source[])
  to service_role;
