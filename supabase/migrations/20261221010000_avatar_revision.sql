-- An upload can be published only while its avatar revision is current.
ALTER TABLE public.profiles
    ADD COLUMN avatar_revision integer NOT NULL DEFAULT 0 CHECK (avatar_revision >= 0);

GRANT UPDATE (avatar_revision) ON TABLE public.profiles TO service_role;
