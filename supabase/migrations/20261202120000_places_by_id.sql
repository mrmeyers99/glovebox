-- Place details for trip stops (Discovery, requirements §9). A stop added
-- from a suggestion keeps its place in stops.place_id; clicking the stop on
-- the map shows the same card as the suggestion did (photo, links, amenities).
--
-- places_by_id: the places with the given ids (at most 100), with the same
-- columns as suggestion_places. Unlike suggestion_places it doesn't need the
-- place to be scored or its tile filled: a stop's place is shown whatever its
-- state. Runs as the caller (security invoker), so places' RLS applies.

create function public.places_by_id(p_place_ids bigint[])
returns table (
  id                      bigint,
  source                  public.place_source,
  source_id               text,
  wikidata                text,
  name                    text,
  kind                    public.place_kind,
  category                text,
  lat                     double precision,
  lng                     double precision,
  tile_key                text,
  tags                    jsonb,
  image_file              text,
  image_credit            text,
  image_license           text,
  wikidata_website        text,
  score                   double precision, -- null until it is scored
  parent_place_id         bigint,
  parent_score            double precision, -- null without a parent, or until it is scored
  parent_name             text,             -- null without a parent
  parent_website_tags     jsonb,            -- the parent's website, contact:website and url tags
  parent_wikidata_website text
)
language sql stable security invoker
set search_path = ''
as $$
  select p.id, p.source, p.source_id, p.wikidata, p.name, p.kind, p.category,
    extensions.st_y(p.location::extensions.geometry),
    extensions.st_x(p.location::extensions.geometry),
    p.tile_key, p.tags, p.image_file, p.image_credit, p.image_license,
    p.wikidata_website, p.score::double precision, p.parent_place_id,
    parent.score::double precision, parent.name,
    case when parent.id is not null then jsonb_strip_nulls(jsonb_build_object(
      'website', parent.tags -> 'website',
      'contact:website', parent.tags -> 'contact:website',
      'url', parent.tags -> 'url')) end,
    parent.wikidata_website
  from public.places p
  left join public.places parent on parent.id = p.parent_place_id
  where p.id = any (p_place_ids[1:100])
  order by p.id
$$;

revoke all on function public.places_by_id(bigint[]) from public, anon;
grant execute on function public.places_by_id(bigint[])
  to authenticated, service_role;
