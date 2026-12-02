-- Nightly CSV archives are private and uploaded by the server-side cron route.
insert into storage.buckets (id, name, public, allowed_mime_types)
values ('movement-exports', 'movement-exports', false, array['text/csv'])
on conflict (id) do update
set public = false,
    allowed_mime_types = excluded.allowed_mime_types;
