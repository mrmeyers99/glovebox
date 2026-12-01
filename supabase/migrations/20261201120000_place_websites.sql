-- Websites on suggestions (Discovery, requirements §9).
--
-- places.wikidata_website: the official website (P856) of the place's
-- Wikidata item, stored by the enrichment worker. It is the fallback when the
-- OSM tags have no website, which is common for parks.
--
-- suggestion_places also returns the place's wikidata_website, and the
-- parent's website tags and wikidata_website, so a campground without a
-- website can link to its park's.

alter table public.places add column wikidata_website text
  check (wikidata_website ~* '^https?://\S+$');

create or replace function public.store_place_enrichment(p_places jsonb)
returns integer
language plpgsql volatile
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.places p
     set sitelinks = e.sitelinks,
         pageviews_month = e.pageviews_month,
         commons_files = e.commons_files,
         image_file = e.image_file,
         image_credit = e.image_credit,
         image_license = e.image_license,
         wikidata_website = e.wikidata_website,
         score = e.score,
         enriched_at = now(),
         enrich_next_attempt_at = null
    from jsonb_to_recordset(coalesce(p_places, '[]')) as e(
      id bigint, wikidata text, sitelinks integer, pageviews_month integer,
      commons_files integer, image_file text, image_credit text, image_license text,
      wikidata_website text, score numeric)
   where p.id = e.id and p.wikidata is not distinct from e.wikidata;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

drop function public.suggestion_places(text[], public.place_kind);

create function public.suggestion_places(
  p_tile_keys text[],
  p_kind public.place_kind
)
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
  score                   double precision,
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
  join public.place_tiles t on t.tile_key = p.tile_key and t.status <> 'pending'
  left join public.places parent on parent.id = p.parent_place_id
  where p.tile_key = any (p_tile_keys)
    and p.kind = p_kind
    and p.score is not null
  order by p.id
$$;

revoke all on function public.suggestion_places(text[], public.place_kind) from public, anon;
grant execute on function public.suggestion_places(text[], public.place_kind)
  to authenticated, service_role;

-- Parks that already hold a campground get their Wikidata website on the next
-- enrichment run instead of within 90 days. Their score stays meanwhile.
update public.places
   set enriched_at = null
 where wikidata is not null
   and id in (select parent_place_id from public.places where parent_place_id is not null);
