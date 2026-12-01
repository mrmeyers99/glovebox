-- Searching suggestions by name, for the Add stop place search (Discovery,
-- requirements §9). The app searches the geocoder and this together and
-- lists matching suggestions first.
--
-- search_suggestion_places: up to p_limit (at most 10) places in the given
-- tiles whose name contains p_query, ignoring case. The same places
-- suggestion_places answers with (scored, in tiles that have been filled),
-- either kind. Names that are the query come first, then names that start
-- with it, then names with a word that starts with it, then the rest; within
-- each, the best scored (a campground counts its park's score, as its
-- ranking does). Queries shorter than 2 characters find nothing. Runs as the
-- caller (security invoker), so places' RLS applies.

create function public.search_suggestion_places(
  p_tile_keys text[],
  p_query text,
  p_limit integer default 5
)
returns table (
  id          bigint,
  name        text,
  kind        public.place_kind,
  category    text,
  lat         double precision,
  lng         double precision,
  parent_name text -- null without a parent
)
language sql stable security invoker
set search_path = ''
as $$
  with q as (
    select lower(btrim(p_query)) as text,
      -- The query as a LIKE pattern that matches it literally.
      replace(replace(replace(lower(btrim(p_query)), '\', '\\'), '%', '\%'), '_', '\_')
        as pattern
  )
  select p.id, p.name, p.kind, p.category,
    extensions.st_y(p.location::extensions.geometry),
    extensions.st_x(p.location::extensions.geometry),
    parent.name
  from q, public.places p
  join public.place_tiles t on t.tile_key = p.tile_key and t.status <> 'pending'
  left join public.places parent on parent.id = p.parent_place_id
  where char_length(q.text) >= 2
    and p.tile_key = any (p_tile_keys)
    and p.score is not null
    and lower(p.name) like '%' || q.pattern || '%'
  order by
    case
      when lower(p.name) = q.text then 0
      when lower(p.name) like q.pattern || '%' then 1
      when lower(p.name) ~ ('(^|[^[:alnum:]])' || regexp_replace(q.text, '([^[:alnum:][:space:]])', '\\\1', 'g')) then 2
      else 3
    end,
    p.score + coalesce(parent.score, 0) desc,
    p.id
  limit least(greatest(coalesce(p_limit, 5), 0), 10)
$$;

revoke all on function public.search_suggestion_places(text[], text, integer) from public, anon;
grant execute on function public.search_suggestion_places(text[], text, integer)
  to authenticated, service_role;
