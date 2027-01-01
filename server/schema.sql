-- Total Recall schema. Every table the app uses is declared here.
-- Safe to run again: every statement is idempotent, so upgrades from version 1 just work.
-- Tables that need the search extension live in schema-library.sql.

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,                       -- sha256 of the cookie token, never the token itself
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id uuid REFERENCES projects(id) ON DELETE SET NULL,
  title text NOT NULL DEFAULT 'New chat',
  title_set_by_owner boolean NOT NULL DEFAULT false,
  auto_title_stage integer NOT NULL DEFAULT 0,
  starred boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  hermes_session_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_user_recent ON conversations (user_id, archived_at, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'running', 'waiting', 'failed', 'stopped')),
  run_id text UNIQUE,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conversation ON messages (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  run_id text NOT NULL,
  request_key text NOT NULL,                  -- the agent's request_id, or the event sequence when absent
  request_id text,
  summary text NOT NULL DEFAULT '',
  choices jsonb NOT NULL DEFAULT '[]'::jsonb,
  decision text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, request_key)
);

-- The jobs your agent did on a real case: which one, what came out, and what you still changed.
CREATE TABLE IF NOT EXISTS job_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job text NOT NULL,                          -- the name of the skill
  about text NOT NULL,                        -- the real case
  made text NOT NULL,                         -- what came out, and where it is
  changed text NOT NULL DEFAULT '',           -- what you corrected. Empty: nothing
  place text NOT NULL,                        -- the chat or session it happened in
  said integer NOT NULL DEFAULT 0,            -- how much had been said there by then
  via text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dashboard_cards (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL,
  data jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS sms_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider_id text UNIQUE,
  client_request_id text UNIQUE,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  peer text NOT NULL,                          -- the other person's number, E.164
  body text NOT NULL DEFAULT '',
  status text NOT NULL,
  status_rank integer NOT NULL DEFAULT 0,
  error text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sms_messages_thread ON sms_messages (user_id, peer, created_at);

CREATE TABLE IF NOT EXISTS sms_optouts (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  peer text NOT NULL,
  opted_out_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, peer)
);

CREATE TABLE IF NOT EXISTS webhook_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  target text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- version 2 ----------
ALTER TABLE users ADD COLUMN IF NOT EXISTS env_password_mark text;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS progress text;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS finished_at timestamptz;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS source text;
ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_status_check;
ALTER TABLE messages ADD CONSTRAINT messages_status_check CHECK (status IN ('done', 'queued', 'running', 'waiting', 'failed', 'stopped'));
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS execution_generation integer;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS deadline_at timestamptz;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS answers jsonb;          -- the exact words for yes and no, when it was a question
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS pressed text;           -- the button you pressed, written down before your agent hears it
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS pressed_at timestamptz; -- so your agent can ask here if a yes really came from you
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS indexed_at timestamptz;

-- Photos and files you send, and files your agent hands back.
CREATE TABLE IF NOT EXISTS files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  mime text NOT NULL DEFAULT 'application/octet-stream',
  size integer NOT NULL,
  data bytea NOT NULL,
  origin text NOT NULL DEFAULT 'owner' CHECK (origin IN ('owner', 'agent')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The shelf in your library: everything made, sent or added. A file or a link, the chat it came from, and its project.
CREATE TABLE IF NOT EXISTS shelf (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  about text NOT NULL DEFAULT '',
  file_id uuid REFERENCES files(id) ON DELETE CASCADE,
  url text,
  source_id uuid,                           -- its words in the library, when it is a document that can be read
  conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  project_id uuid REFERENCES projects(id) ON DELETE SET NULL,
  origin text NOT NULL DEFAULT 'owner' CHECK (origin IN ('owner', 'agent')),
  starred boolean NOT NULL DEFAULT false,
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (file_id IS NOT NULL OR url IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS shelf_file ON shelf (user_id, file_id) WHERE file_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS shelf_url ON shelf (user_id, url) WHERE url IS NOT NULL;
CREATE INDEX IF NOT EXISTS shelf_recent ON shelf (user_id, removed_at, updated_at DESC);

-- Links that open without signing in (server/share.js). Not live: your agent asked and you haven't said OK.
CREATE TABLE IF NOT EXISTS shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_id uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  title text NOT NULL,
  sha text NOT NULL,                        -- what was in it, so the same page never asks twice
  token text NOT NULL UNIQUE,
  live_at timestamptz,
  off_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Versions of this app that your agent made for you (server/versions.js). At most one is live. None: the app as it came.
CREATE TABLE IF NOT EXISTS app_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  number integer NOT NULL,
  title text NOT NULL,
  files jsonb NOT NULL,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'live', 'old', 'undone', 'failed', 'outdated', 'refused')),
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS app_versions_live ON app_versions (user_id) WHERE state = 'live';

-- Small key/value store for the app itself (agent plan, setup marks, saved keys for email).
CREATE TABLE IF NOT EXISTS kv (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

-- Things you or your agent still owe someone. Every one can carry a due date.
CREATE TABLE IF NOT EXISTS tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  detail text NOT NULL DEFAULT '',
  person text NOT NULL DEFAULT '',
  due_on date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dropped')),
  added_by text NOT NULL DEFAULT 'owner',
  proof text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS goal text NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS instructions text NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES projects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS tasks_open ON tasks (user_id, status, due_on);

-- People your agent should know before it writes to them.
CREATE TABLE IF NOT EXISTS people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  aliases text[] NOT NULL DEFAULT '{}',
  emails text[] NOT NULL DEFAULT '{}',
  phones text[] NOT NULL DEFAULT '{}',
  relationship text NOT NULL DEFAULT '',
  how_to_talk text NOT NULL DEFAULT '',
  facts jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text NOT NULL DEFAULT '',
  last_contact_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS people_user ON people (user_id, lower(name));

-- Where your library gets fed from, and when each feed last delivered something.
CREATE TABLE IF NOT EXISTS feeds (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL,
  title text NOT NULL,
  expected_hours integer NOT NULL DEFAULT 168,
  enabled boolean NOT NULL DEFAULT true,
  last_item_at timestamptz,
  last_run_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

-- Sign-ins for your other AIs and for the AI that helps you build. Only a fingerprint is stored, never the key.
CREATE TABLE IF NOT EXISTS access_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('builder', 'progress', 'mcp', 'mcp_refresh')),
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  client_id text,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pairings (
  id text PRIMARY KEY,
  code text NOT NULL,
  name text NOT NULL,
  scope text NOT NULL DEFAULT 'build' CHECK (scope IN ('build', 'progress')),   -- help you build, or only see which steps are done
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'used')),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_clients (
  id text PRIMARY KEY,
  name text NOT NULL,
  redirect_uris jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash text PRIMARY KEY,
  client_id text NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  challenge text NOT NULL,
  expires_at timestamptz NOT NULL
);

-- Every saved version of your agent's personality and rules, so any change can be undone.
CREATE TABLE IF NOT EXISTS agent_file_versions (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file text NOT NULL,
  content text NOT NULL,
  changed_by text NOT NULL DEFAULT 'owner',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS backups (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  ok boolean NOT NULL,
  size bigint NOT NULL DEFAULT 0,
  detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS backup_files (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- What your agent prepared in a connected app and may not do by itself (server/oks.js). The exact call is kept here,
-- and your OK, given in the app while you are signed in, runs this copy. Once.
CREATE TABLE IF NOT EXISTS app_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  tool text NOT NULL,
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  fingerprint text NOT NULL,
  app text NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,                       -- all of it, as you read it before you said yes
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'doing', 'done', 'refused', 'failed', 'unsure', 'expired', 'stopped')),
  note text,
  result jsonb,
  told_at timestamptz,                         -- when your agent heard how it ended
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS app_requests_open ON app_requests (user_id, state, created_at);

-- What you removed, whole, for nine days (server/aside.js). Never searched, and never in a copy.
CREATE TABLE IF NOT EXISTS set_aside (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL,
  thing text NOT NULL,
  rows jsonb NOT NULL,
  removed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, type, thing)
);

-- Only plain activity labels are kept. Resume after the last saved tool boundary.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS steps jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS step_seq bigint NOT NULL DEFAULT -1;
CREATE INDEX IF NOT EXISTS messages_activity ON messages (updated_at DESC) WHERE role = 'assistant';

-- Existing chats start read. An acknowledgement names the exact answer on screen.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS unread_message_id uuid;
