-- 154: event cover photos open again (Agent 08). Safe to run twice.
--
-- Covers are stored in the private "photos" bucket, but the upload saved a
-- public link, which never opens for a private bucket. New uploads save an
-- address in the app (/api/events/cover?path=...) that checks who is asking and
-- answers with a short-lived signed link. This rewrites covers saved the old
-- way to the same address. Only the address changes; the file stays where it
-- is, and the old link can be rebuilt from the path in the new one.

UPDATE public.events
SET cover_image_url = '/api/events/cover?path=' ||
  substring(cover_image_url FROM '/storage/v1/object/public/photos/(event-covers/[^?#]+)')
WHERE cover_image_url ~ '^https?://[^/]+/storage/v1/object/public/photos/event-covers/[^?#]+';
