-- Neon PostgreSQL schema for mymultisig-app
-- Run this in the Neon SQL Editor (console.neon.tech) or via psql:
--   psql $DATABASE_URL -f src/lib/db/schema.sql

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS multisig_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  multi_sig_address TEXT NOT NULL,
  request JSONB NOT NULL,
  description TEXT NOT NULL,
  submitter TEXT NOT NULL,
  signatures JSONB NOT NULL DEFAULT '[]',
  owner_signers JSONB NOT NULL DEFAULT '[]',
  date_submitted TEXT NOT NULL,
  date_executed TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_executed BOOLEAN NOT NULL DEFAULT false,
  is_cancelled BOOLEAN NOT NULL DEFAULT false,
  is_confirmed BOOLEAN NOT NULL DEFAULT false,
  is_successful BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_multisig_requests_multi_sig_address_is_active
  ON multisig_requests (multi_sig_address, is_active);

CREATE INDEX IF NOT EXISTS idx_multisig_requests_id ON multisig_requests (id);

-- Queue ordering + cascade invalidation columns. Added after the initial
-- release so existing rows backfill implicitly (nullable txn_nonce; the two
-- text columns default to ''). Run the same ALTER TABLE statements on Neon
-- before deploying the API changes that read them.
ALTER TABLE multisig_requests
  ADD COLUMN IF NOT EXISTS txn_nonce TEXT;
ALTER TABLE multisig_requests
  ADD COLUMN IF NOT EXISTS date_cancelled TEXT NOT NULL DEFAULT '';
ALTER TABLE multisig_requests
  ADD COLUMN IF NOT EXISTS cancelled_by TEXT NOT NULL DEFAULT '';

-- Composite index that matches the GET /api/multisig-requests ordering:
-- active rows for one wallet, sorted by effective nonce then submission
-- time. txn_nonce NULLS LAST keeps unpinned requests (effective nonce =
-- wallet nonce) above pinned higher-nonced ones.
CREATE INDEX IF NOT EXISTS idx_multisig_requests_queue_order
  ON multisig_requests (multi_sig_address, is_active, is_executed, is_cancelled, txn_nonce NULLS LAST, date_submitted);

CREATE TABLE IF NOT EXISTS multisig_wallets (
  id SERIAL PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  chain_name TEXT NOT NULL,
  factory_address TEXT NOT NULL,
  contract_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  address TEXT NOT NULL,
  threshold INTEGER NOT NULL,
  owner_count INTEGER NOT NULL,
  nonce INTEGER NOT NULL DEFAULT 0,
  owners JSONB NOT NULL DEFAULT '[]',
  is_deployed BOOLEAN DEFAULT true,
  wallet_type TEXT NOT NULL DEFAULT 'simple',
  allow_only_owner_request BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Idempotent migration for databases created before wallet_type existed.
ALTER TABLE multisig_wallets ADD COLUMN IF NOT EXISTS wallet_type TEXT NOT NULL DEFAULT 'simple';
ALTER TABLE multisig_wallets ADD COLUMN IF NOT EXISTS allow_only_owner_request BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS address_book (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  owner_address TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  address TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'wallet',
  is_public BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Idempotent migration for databases created before entry visibility existed.
-- Public entries are readable by MyMultiSig admins (see getPublicAddressBook)
-- so widely shared contracts can be reviewed for official support.
ALTER TABLE address_book ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT false;

-- One label per (owner, chain, address); upserts key on this.
CREATE UNIQUE INDEX IF NOT EXISTS idx_address_book_owner_chain_address
  ON address_book (LOWER(owner_address), chain_id, LOWER(address));

-- Deduplicate wallets saved more than once (keep the newest row), then make
-- (chain, address) unique so re-imports upsert instead of duplicating.
DELETE FROM multisig_wallets a USING multisig_wallets b
  WHERE a.id < b.id AND a.chain_id = b.chain_id AND LOWER(a.address) = LOWER(b.address);
CREATE UNIQUE INDEX IF NOT EXISTS idx_multisig_wallets_chain_address
  ON multisig_wallets (chain_id, LOWER(address));

CREATE TABLE IF NOT EXISTS saved_contracts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  owner_address TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  chain_name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL,
  name TEXT NOT NULL,
  abi JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_contracts_owner_chain_address
  ON saved_contracts (LOWER(owner_address), chain_id, LOWER(address));

CREATE TABLE IF NOT EXISTS factories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  owner_address TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  chain_name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_factories_owner_chain_address
  ON factories (LOWER(owner_address), chain_id, LOWER(address));

-- Slack app installation. One row per Slack workspace that installed the bot.
-- The bot token is encrypted at rest (AES-256-GCM, see src/lib/slack/crypto.ts).
-- installed_by_wallet is nullable: an install from a non-SIWE browser still
-- succeeds; the row is just absent from any wallet's /api/slack/workspaces list.
CREATE TABLE IF NOT EXISTS slack_workspaces (
  team_id TEXT PRIMARY KEY,
  team_name TEXT NOT NULL,
  bot_token_encrypted TEXT NOT NULL,
  bot_user_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  installed_by_wallet TEXT,
  installed_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_slack_workspaces_installed_by_wallet
  ON slack_workspaces (LOWER(installed_by_wallet));

-- Per-(workspace, slack_user) row that maps a Slack identity to an optional
-- wallet address. The next PR will populate this when a user runs a slash
-- command from their linked wallet.
CREATE TABLE IF NOT EXISTS slack_user_links (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  team_id TEXT NOT NULL,
  slack_user_id TEXT NOT NULL,
  wallet_address TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_slack_user_links_team_user
  ON slack_user_links (team_id, slack_user_id);

-- Per-(workspace, channel, multisig) binding. Tells the notifier which channel
-- a new-request message should land in. Channel bindings are created from the
-- settings page (next PR); the table is here so the foundation can already
-- read the shape and so subsequent migrations don't have to add a column.
CREATE TABLE IF NOT EXISTS slack_channel_configs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  team_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  channel_name TEXT,
  multisig_address TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_slack_channel_configs_binding
  ON slack_channel_configs (team_id, channel_id, LOWER(multisig_address), chain_id);

-- Discord app installation. One row per Discord guild that installed the bot.
-- Mirrors slack_workspaces (team_id → guild_id) so the same encryption,
-- null-installed_by_wallet semantics, and lazy-deletion patterns apply.
-- The bot token is encrypted at rest (AES-256-GCM, see src/lib/discord/crypto.ts).
-- installed_by_wallet is nullable: an install from a non-SIWE browser still
-- succeeds; the row is just absent from any wallet's /api/discord/workspaces list.
CREATE TABLE IF NOT EXISTS discord_workspaces (
  guild_id TEXT PRIMARY KEY,
  guild_name TEXT NOT NULL,
  bot_token_encrypted TEXT NOT NULL,
  application_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  installed_by_wallet TEXT,
  installed_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discord_workspaces_installed_by_wallet
  ON discord_workspaces (LOWER(installed_by_wallet));

-- Per-(guild, discord_user) row that maps a Discord identity to an optional
-- wallet address. Populated when a user runs a slash command from a wallet
-- they have already verified via SIWE.
CREATE TABLE IF NOT EXISTS discord_user_links (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  wallet_address TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_discord_user_links_guild_user
  ON discord_user_links (guild_id, discord_user_id);

-- Per-(guild, channel, multisig) binding. Tells the notifier which channel a
-- new-request message should land in. Channel bindings are created from the
-- settings page (next PR); the table is here so the foundation can already
-- read the shape and so subsequent migrations don't have to add a column.
CREATE TABLE IF NOT EXISTS discord_channel_configs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  channel_name TEXT,
  multisig_address TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_discord_channel_configs_binding
  ON discord_channel_configs (guild_id, channel_id, LOWER(multisig_address), chain_id);

-- Telegram bot installation. Telegram has no workspace concept like Slack
-- teams or Discord guilds — one bot token maps to one global installation.
-- We track the encrypted bot token AND the encrypted webhook secret token
-- (the latter is generated at install time and sent back on every update
-- via the X-Telegram-Bot-Api-Secret-Token header). Mirrors discord_workspaces
-- with guild_id → id (UUID PK) and the added is_active column.
--
-- is_active enforces "at most one active installation" at the DB level via
-- a partial unique index — a second setWebhook would override the first
-- anyway, so the handler accepts the new one and deactivates the previous.
-- installed_by_wallet is nullable for the same reason as the Discord/Slack
-- rows: an install from a non-SIWE browser still succeeds.
CREATE TABLE IF NOT EXISTS telegram_installations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  bot_username TEXT NOT NULL,
  bot_id BIGINT NOT NULL,
  bot_token_encrypted TEXT NOT NULL,
  webhook_secret_encrypted TEXT NOT NULL,
  installed_by_wallet TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  installed_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telegram_installations_installed_by_wallet
  ON telegram_installations (LOWER(installed_by_wallet));

CREATE UNIQUE INDEX IF NOT EXISTS idx_telegram_installations_active
  ON telegram_installations (is_active) WHERE is_active = true;

-- Per-(installation, telegram_user) row that maps a Telegram identity to an
-- optional wallet address. Populated when a user runs a slash command from
-- a wallet they have already verified via SIWE — the next PR wires the
-- SIWE-style challenge inside Telegram.
CREATE TABLE IF NOT EXISTS telegram_user_links (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  installation_id UUID NOT NULL,
  telegram_user_id BIGINT NOT NULL,
  chat_id BIGINT,
  wallet_address TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_telegram_user_links_installation_user
  ON telegram_user_links (installation_id, telegram_user_id);

-- Per-(bot, chat, multisig) binding. Mirrors discord_channel_configs with
-- guild_id/channel_id → installation_id/chat_id. The settings UI exposes
-- bindings in the next PR; the table exists here so the schema commit is
-- additive and the binding flow doesn't require another migration.
CREATE TABLE IF NOT EXISTS telegram_chat_configs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  installation_id UUID NOT NULL,
  chat_id BIGINT NOT NULL,
  chat_title TEXT,
  multisig_address TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_telegram_chat_configs_binding
  ON telegram_chat_configs (installation_id, chat_id, LOWER(multisig_address), chain_id);

-- Email notification recipients. One row per owner wallet: the signer's
-- address (lowercased) maps to the inbox that receives "request needs your
-- signature" and "threshold reached" emails. A row starts unverified
-- (verified_at NULL) and only receives mail after the confirm link is
-- clicked (double opt-in). link_token is a random, per-row token embedded in
-- the confirm and unsubscribe links. It is not a credential: it only gates
-- confirming or removing this one inbox, and it must be readable so every
-- notification can carry its own unsubscribe link.
CREATE TABLE IF NOT EXISTS email_recipients (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  wallet_address TEXT NOT NULL,
  email TEXT NOT NULL,
  verified_at TIMESTAMPTZ,
  link_token TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_email_recipients_wallet
  ON email_recipients (LOWER(wallet_address));

CREATE UNIQUE INDEX IF NOT EXISTS idx_email_recipients_link_token
  ON email_recipients (link_token);

-- Scoped API keys for AI agents and scripts (MCP server, CLI, SDK). A key
-- acts as the wallet that minted it (owner_address) but only for the scopes
-- listed: read, propose, sign, manage. Keys are minted from a SIWE session
-- at /settings/api-keys and can never mint other keys. Only the SHA-256 of the
-- full token is stored; key_prefix (first 12 chars, e.g. "mms_AbC123xy")
-- lets the owner recognise a key in the list. wallet_addresses, when
-- non-empty, restricts mutating calls to those multisig addresses
-- (lowercased).
CREATE TABLE IF NOT EXISTS agent_api_keys (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  owner_address TEXT NOT NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  scopes TEXT[] NOT NULL DEFAULT '{}',
  wallet_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_api_keys_hash
  ON agent_api_keys (key_hash);

CREATE INDEX IF NOT EXISTS idx_agent_api_keys_owner
  ON agent_api_keys (LOWER(owner_address));

-- Wallets that connected to the app. One row per address (lowercased),
-- created or refreshed on every successful SIWE sign-in (see
-- src/lib/db/users.ts). Every other table keeps its address columns; the
-- user_id foreign keys below are added alongside them so admin views can
-- join activity to a user without LOWER() address matching.
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  address TEXT NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sign_in_count INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_address ON users (address);

-- Relations from users to multisigs, transaction requests and signatures.
-- Nullable with ON DELETE SET NULL: rows written before the users table
-- existed, or by a caller whose user row could not be written, stay valid.
ALTER TABLE multisig_wallets
  ADD COLUMN IF NOT EXISTS created_by_user_id UUID REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE multisig_requests
  ADD COLUMN IF NOT EXISTS submitter_user_id UUID REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE multisig_requests
  ADD COLUMN IF NOT EXISTS executed_by_user_id UUID REFERENCES users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_multisig_wallets_created_by_user ON multisig_wallets (created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_multisig_requests_submitter_user ON multisig_requests (submitter_user_id);
CREATE INDEX IF NOT EXISTS idx_multisig_requests_executed_by_user ON multisig_requests (executed_by_user_id);

-- Who signed which request. The signatures themselves stay in
-- multisig_requests.signatures (the blob the contract consumes); this table
-- records the user behind each off-chain signature so a user's signing
-- history is one indexed lookup. Rows go away with their request, and a
-- signature reset (signatures -> []) deletes the request's rows.
CREATE TABLE IF NOT EXISTS request_signatures (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  request_id UUID NOT NULL REFERENCES multisig_requests (id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  signed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_request_signatures_request_user
  ON request_signatures (request_id, user_id);
CREATE INDEX IF NOT EXISTS idx_request_signatures_user ON request_signatures (user_id);

-- Backfill: every address that already submitted a request has signed in
-- with SIWE, so it becomes a user and its requests point at it.
INSERT INTO users (address)
  SELECT DISTINCT LOWER(submitter) FROM multisig_requests WHERE submitter <> ''
  ON CONFLICT (address) DO NOTHING;
UPDATE multisig_requests r SET submitter_user_id = u.id
  FROM users u
  WHERE r.submitter_user_id IS NULL AND u.address = LOWER(r.submitter);
