-- Your library: every source you saved, cut into searchable pieces.
-- __VECTOR__ becomes vector(384) when the pgvector extension is available, and text when it is not
-- (search then runs on words alone).
CREATE TABLE IF NOT EXISTS sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,                       -- chatgpt, claude, note, document, email, meeting, chat ...
  external_id text NOT NULL,                -- the other tool's own id, so the same item never lands twice
  title text NOT NULL DEFAULT '',
  url text,
  project text NOT NULL DEFAULT '',
  occurred_at timestamptz,                  -- when it happened. Never the import date.
  body text NOT NULL DEFAULT '',            -- the exact text, kept whole
  content_hash text NOT NULL,
  removed_secrets integer NOT NULL DEFAULT 0,
  import_id uuid,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, external_id)
);
-- How sure the day is. '' it was written down somewhere, 'file' it is only the day on the file, 'today' it is only the day it came in.
ALTER TABLE sources ADD COLUMN IF NOT EXISTS date_from text NOT NULL DEFAULT '';
-- What the owner put right by hand: title, date, project. The same export, brought in again, leaves those alone.
ALTER TABLE sources ADD COLUMN IF NOT EXISTS fixed text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS sources_recent ON sources (user_id, occurred_at DESC NULLS LAST) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS sources_kind ON sources (user_id, kind) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS chunks (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  position integer NOT NULL,
  content text NOT NULL,
  search tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  embedding __VECTOR__,
  embed_model text
);
CREATE INDEX IF NOT EXISTS chunks_source ON chunks (source_id, position);
CREATE INDEX IF NOT EXISTS chunks_words ON chunks USING gin (search);
CREATE INDEX IF NOT EXISTS chunks_todo ON chunks (id) WHERE embed_model IS NULL;

CREATE TABLE IF NOT EXISTS imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  label text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
  found integer NOT NULL DEFAULT 0,
  added integer NOT NULL DEFAULT 0,
  updated integer NOT NULL DEFAULT 0,
  skipped integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  removed_secrets integer NOT NULL DEFAULT 0,
  problems jsonb NOT NULL DEFAULT '[]'::jsonb,
  oldest timestamptz,
  newest timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
-- What did not come in: chats with nothing in them, chats this app does not understand, chats read with a guess,
-- files that could not be read to the end, and [number, title] of each chat that is missing.
ALTER TABLE imports ADD COLUMN IF NOT EXISTS empty integer NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN IF NOT EXISTS odd integer NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN IF NOT EXISTS guessed integer NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN IF NOT EXISTS broken integer NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN IF NOT EXISTS missing jsonb NOT NULL DEFAULT '[]'::jsonb;
-- Big exports come in parts. Which files were read whole, which were torn, and which parts were never here.
ALTER TABLE imports ADD COLUMN IF NOT EXISTS parts jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Practice files (server/practice.js): 0 is your own, 1 and 2 are the two halves of Sam's.
ALTER TABLE imports ADD COLUMN IF NOT EXISTS practice smallint NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS sources_import ON sources (import_id) WHERE import_id IS NOT NULL;

-- Dated facts beat old notes. When a fact changes, the new one points at the one it replaced.
CREATE TABLE IF NOT EXISTS facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject text NOT NULL,
  statement text NOT NULL,
  as_of date NOT NULL DEFAULT CURRENT_DATE,
  source_id uuid REFERENCES sources(id) ON DELETE SET NULL,
  replaced_by uuid REFERENCES facts(id) ON DELETE SET NULL,
  search tsvector GENERATED ALWAYS AS (to_tsvector('english', subject || ' ' || statement)) STORED,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS facts_words ON facts USING gin (search);
