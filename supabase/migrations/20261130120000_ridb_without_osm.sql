-- RIDB campgrounds even when Overpass fails (Discovery, requirements §9).
--
-- The fill worker asks Overpass and RIDB for a tile at the same time. When
-- Overpass fails but RIDB answers, it stores the RIDB campgrounds with
-- p_done = false and then marks the tile 'failed' as before, so OSM is
-- retried with the usual back-off. A later full fill merges them with OSM's.
--
-- store_place_tile: p_done = false stores the places without marking the
-- tile 'done', and leaves out RIDB campgrounds that an earlier OSM fill
-- merged into an OSM place.
--
-- suggestion_places and scoring_place_tiles now read every tile that has
-- been fetched at least once (any status but 'pending'), so a failed tile's
-- RIDB campgrounds are suggested, and so are the places a failed refresh of
-- a done tile left in place.

drop function public.store_place_tile(text, jsonb, public.place_source[]);

create function public.store_place_tile(
  p_tile_key text,
  p_places jsonb,
  p_sources public.place_source[] default '{osm}',
  p_done boolean default true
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

  -- RIDB alone: leave out RIDB campgrounds an earlier OSM fill already merged
  -- into one of its campgrounds (their details live on that OSM place).
  if not p_done then
    delete from tile_places e
     where e.source = 'ridb'
       and exists (select 1 from public.places o
                    where o.tile_key = p_tile_key and o.source = 'osm'
                      and o.tags -> 'ridb' ->> 'facility_id' = e.source_id);
  end if;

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

  if p_done then
    update public.place_tiles
       set status = 'done', fetched_at = now(), error = null, attempts = 0,
           next_attempt_at = null
     where tile_key = p_tile_key;
  end if;

  drop table tile_places;
  return v_count;
end
$$;

revoke all on function public.store_place_tile(text, jsonb, public.place_source[], boolean)
  from public, anon, authenticated;
grant execute on function public.store_place_tile(text, jsonb, public.place_source[], boolean)
  to service_role;

create or replace function public.suggestion_places(
  p_tile_keys text[],
  p_kind public.place_kind
)
returns table (
  id              bigint,
  source          public.place_source,
  source_id       text,
  wikidata        text,
  name            text,
  kind            public.place_kind,
  category        text,
  lat             double precision,
  lng             double precision,
  tile_key        text,
  tags            jsonb,
  image_file      text,
  image_credit    text,
  image_license   text,
  score           double precision,
  parent_place_id bigint,
  parent_score    double precision, -- null without a parent, or until it is scored
  parent_name     text              -- null without a parent
)
language sql stable security invoker
set search_path = ''
as $$
  select p.id, p.source, p.source_id, p.wikidata, p.name, p.kind, p.category,
    extensions.st_y(p.location::extensions.geometry),
    extensions.st_x(p.location::extensions.geometry),
    p.tile_key, p.tags, p.image_file, p.image_credit, p.image_license,
    p.score::double precision, p.parent_place_id, parent.score::double precision,
    parent.name
  from public.places p
  join public.place_tiles t on t.tile_key = p.tile_key and t.status <> 'pending'
  left join public.places parent on parent.id = p.parent_place_id
  where p.tile_key = any (p_tile_keys)
    and p.kind = p_kind
    and p.score is not null
  order by p.id
$$;


create or replace function public.scoring_place_tiles(
  p_tile_keys text[],
  p_kind public.place_kind
)
returns table (tile_key text)
language sql stable security invoker
set search_path = ''
as $$
  select distinct p.tile_key
  from public.places p
  join public.place_tiles t on t.tile_key = p.tile_key and t.status <> 'pending'
  where p.tile_key = any (p_tile_keys)
    and p.kind = p_kind
    and p.score is null
    and (p.enrich_next_attempt_at is null
         or p.enrich_next_attempt_at < now() + interval '10 minutes')
$$;

