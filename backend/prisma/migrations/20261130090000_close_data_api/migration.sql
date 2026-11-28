-- Phase 6: close the Supabase Data API to NoteSpace's tables.
--
-- Supabase publishes tables in the "public" schema through its auto-generated REST API, and on many
-- projects new tables there are granted to the "anon" and "authenticated" roles. Supabase's
-- documentation: a table in an exposed schema without Row Level Security "is readable and writable by
-- any role with a grant on it". The publishable key is sent to browsers (for signed uploads), so
-- without this, anyone could read users, password hashes and notes through that API.
--
-- NoteSpace never uses the Data API: the server reaches the database only through Prisma, as the
-- table owner / a role with BYPASSRLS, which RLS does not restrict. So:
--   1. Row Level Security is enabled, with no policies, on every table in "public" (Supabase: "no
--      data is accessible through the API when using a publishable key, until you create policies").
--   2. Where Supabase's API roles exist, their privileges on these tables are revoked as well, and
--      they no longer receive privileges on tables created later by the role running migrations.
-- On a plain PostgreSQL server (development, self-hosting) step 2 is skipped and step 1 changes
-- nothing for the owner. Data is not modified.
DO $$
DECLARE
  t record;
  r text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;

  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
    END IF;
  END LOOP;
END $$;
