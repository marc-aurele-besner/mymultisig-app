import { bigint, boolean, integer, jsonb, pgTable, serial, text, timestamp, uuid } from 'drizzle-orm/pg-core'

// Drizzle table definitions for the mymultisig Neon database. Column names
// stay snake_case to match the production schema in src/lib/db/schema.sql
// (the .sql is the migration source of truth — drizzle just gives us typed
// queries). TS property names are camelCase so the query results line up
// with the shapes in src/models/MultiSigs.ts without a hand-written mapper.
//
// JSONB columns get a $type<T> hint so callers see a useful type rather
// than `unknown`.

// Wallets that connected to the app (one row per lowercased address),
// refreshed on every SIWE sign-in. See src/lib/db/users.ts.
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  address: text('address').notNull(),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  signInCount: integer('sign_in_count').notNull().default(0)
})

export const multisigRequests = pgTable('multisig_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  multiSigAddress: text('multi_sig_address').notNull(),
  request: jsonb('request').$type<Record<string, unknown>>().notNull(),
  description: text('description').notNull(),
  submitter: text('submitter').notNull(),
  signatures: jsonb('signatures').$type<string[]>().notNull().default([]),
  ownerSigners: jsonb('owner_signers').$type<string[]>().notNull().default([]),
  dateSubmitted: text('date_submitted').notNull(),
  dateExecuted: text('date_executed').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  isExecuted: boolean('is_executed').notNull().default(false),
  isCancelled: boolean('is_cancelled').notNull().default(false),
  isConfirmed: boolean('is_confirmed').notNull().default(false),
  isSuccessful: boolean('is_successful').notNull().default(false),
  // Effective nonce copy. For pinned (Extended) requests this matches
  // request->>'txnNonce'; for unpinned requests it stays NULL so the cascade
  // predicate can treat them as "at the wallet's current nonce".
  txnNonce: text('txn_nonce'),
  // Set when the cascade invalidates a row or the owner manually cancels
  // it. cancelled_by carries 'cascade' or the owner's wallet address.
  dateCancelled: text('date_cancelled').notNull().default(''),
  cancelledBy: text('cancelled_by').notNull().default(''),
  submitterUserId: uuid('submitter_user_id').references(() => users.id, { onDelete: 'set null' }),
  executedByUserId: uuid('executed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow()
})

export const multisigWallets = pgTable('multisig_wallets', {
  id: serial('id').primaryKey(),
  chainId: integer('chain_id').notNull(),
  chainName: text('chain_name').notNull(),
  factoryAddress: text('factory_address').notNull(),
  contractId: integer('contract_id').notNull(),
  name: text('name').notNull(),
  version: text('version').notNull(),
  address: text('address').notNull(),
  threshold: integer('threshold').notNull(),
  ownerCount: integer('owner_count').notNull(),
  nonce: integer('nonce').notNull().default(0),
  owners: jsonb('owners').$type<string[]>().notNull().default([]),
  isDeployed: boolean('is_deployed').default(true),
  walletType: text('wallet_type').notNull().default('simple'),
  allowOnlyOwnerRequest: boolean('allow_only_owner_request').notNull().default(false),
  createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow()
})

// The user behind each off-chain signature on a request. The signature
// bytes stay in multisig_requests.signatures; this is the relation only.
export const requestSignatures = pgTable('request_signatures', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestId: uuid('request_id')
    .notNull()
    .references(() => multisigRequests.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  signedAt: timestamp('signed_at', { withTimezone: true }).notNull().defaultNow()
})

// Email notification recipient for one owner wallet. See schema.sql for the
// double opt-in + token_hash rationale. wallet_address is matched
// case-insensitively (LOWER) by every reader.
export const emailRecipients = pgTable('email_recipients', {
  id: uuid('id').primaryKey().defaultRandom(),
  walletAddress: text('wallet_address').notNull(),
  email: text('email').notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  linkToken: text('link_token').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow()
})

export const addressBook = pgTable('address_book', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerAddress: text('owner_address').notNull(),
  chainId: integer('chain_id').notNull(),
  address: text('address').notNull(),
  label: text('label').notNull(),
  kind: text('kind').notNull().default('wallet'),
  isPublic: boolean('is_public').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow()
})

export const savedContracts = pgTable('saved_contracts', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerAddress: text('owner_address').notNull(),
  chainId: integer('chain_id').notNull(),
  chainName: text('chain_name').notNull().default(''),
  address: text('address').notNull(),
  name: text('name').notNull(),
  abi: jsonb('abi').$type<unknown[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow()
})

export const factories = pgTable('factories', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerAddress: text('owner_address').notNull(),
  chainId: integer('chain_id').notNull(),
  chainName: text('chain_name').notNull().default(''),
  address: text('address').notNull(),
  name: text('name').notNull(),
  version: text('version').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow()
})

// Slack app installation. See src/lib/db/schema.sql for the column-level
// rationale. The bot token is encrypted at rest; the mapper drops it from
// the client-facing type and exposes a `hasToken` boolean instead so the
// React layer never sees ciphertext.
export const slackWorkspaces = pgTable('slack_workspaces', {
  teamId: text('team_id').primaryKey(),
  teamName: text('team_name').notNull(),
  botTokenEncrypted: text('bot_token_encrypted').notNull(),
  botUserId: text('bot_user_id').notNull(),
  scope: text('scope').notNull(),
  // Nullable: an install from a non-SIWE browser is allowed; the row is
  // simply absent from any wallet's /api/slack/workspaces list.
  installedByWallet: text('installed_by_wallet'),
  installedAt: timestamp('installed_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow()
})

export const slackUserLinks = pgTable('slack_user_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: text('team_id').notNull(),
  slackUserId: text('slack_user_id').notNull(),
  walletAddress: text('wallet_address'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow()
})

export const slackChannelConfigs = pgTable('slack_channel_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: text('team_id').notNull(),
  channelId: text('channel_id').notNull(),
  channelName: text('channel_name'),
  multisigAddress: text('multisig_address').notNull(),
  chainId: integer('chain_id').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow()
})

// Discord app installation. See src/lib/db/schema.sql for the column-level
// rationale. The bot token is encrypted at rest; the mapper drops it from
// the client-facing type and exposes a `hasToken` boolean instead so the
// React layer never sees ciphertext. Mirrors slackWorkspaces with
// team_id → guild_id.
export const discordWorkspaces = pgTable('discord_workspaces', {
  guildId: text('guild_id').primaryKey(),
  guildName: text('guild_name').notNull(),
  botTokenEncrypted: text('bot_token_encrypted').notNull(),
  applicationId: text('application_id').notNull(),
  scope: text('scope').notNull(),
  // Nullable: an install from a non-SIWE browser is allowed; the row is
  // simply absent from any wallet's /api/discord/workspaces list.
  installedByWallet: text('installed_by_wallet'),
  installedAt: timestamp('installed_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow()
})

export const discordUserLinks = pgTable('discord_user_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  guildId: text('guild_id').notNull(),
  discordUserId: text('discord_user_id').notNull(),
  walletAddress: text('wallet_address'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow()
})

export const discordChannelConfigs = pgTable('discord_channel_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  guildId: text('guild_id').notNull(),
  channelId: text('channel_id').notNull(),
  channelName: text('channel_name'),
  multisigAddress: text('multisig_address').notNull(),
  chainId: integer('chain_id').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow()
})

// Telegram bot installation. Mirrors discordWorkspaces with guild_id → id
// (UUID PK; one bot token = one global installation) plus an is_active
// flag. See src/lib/db/schema.sql for the column-level rationale. Both
// the bot token AND the webhook secret token are encrypted at rest; the
// mapper drops both and exposes hasToken: true so React never sees
// ciphertext.
export const telegramInstallations = pgTable('telegram_installations', {
  id: uuid('id').primaryKey().defaultRandom(),
  botUsername: text('bot_username').notNull(),
  botId: bigint('bot_id', { mode: 'number' }).notNull(),
  botTokenEncrypted: text('bot_token_encrypted').notNull(),
  webhookSecretEncrypted: text('webhook_secret_encrypted').notNull(),
  // Nullable: an install from a non-SIWE browser is allowed; the row is
  // simply absent from any wallet's /api/telegram/installations list.
  installedByWallet: text('installed_by_wallet'),
  isActive: boolean('is_active').notNull().default(true),
  installedAt: timestamp('installed_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow()
})

export const telegramUserLinks = pgTable('telegram_user_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  installationId: uuid('installation_id').notNull(),
  telegramUserId: bigint('telegram_user_id', { mode: 'number' }).notNull(),
  chatId: bigint('chat_id', { mode: 'number' }),
  walletAddress: text('wallet_address'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow()
})

export const telegramChatConfigs = pgTable('telegram_chat_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  installationId: uuid('installation_id').notNull(),
  chatId: bigint('chat_id', { mode: 'number' }).notNull(),
  chatTitle: text('chat_title'),
  multisigAddress: text('multisig_address').notNull(),
  chainId: integer('chain_id').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow()
})

// Scoped API keys for AI agents (MCP server, CLI, SDK). See
// src/lib/db/schema.sql for the column-level rationale. Only the SHA-256 of
// the token is stored; the mapper never exposes key_hash.
export const agentApiKeys = pgTable('agent_api_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerAddress: text('owner_address').notNull(),
  name: text('name').notNull(),
  keyPrefix: text('key_prefix').notNull(),
  keyHash: text('key_hash').notNull(),
  scopes: text('scopes').array().notNull().default([]),
  walletAddresses: jsonb('wallet_addresses').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true })
})

export type MultisigRequestRow = typeof multisigRequests.$inferSelect
export type MultisigRequestInsert = typeof multisigRequests.$inferInsert
export type MultisigWalletRow = typeof multisigWallets.$inferSelect
export type MultisigWalletInsert = typeof multisigWallets.$inferInsert
export type AddressBookRow = typeof addressBook.$inferSelect
export type AddressBookInsert = typeof addressBook.$inferInsert
export type SavedContractRow = typeof savedContracts.$inferSelect
export type SavedContractInsert = typeof savedContracts.$inferInsert
export type FactoryRow = typeof factories.$inferSelect
export type FactoryInsert = typeof factories.$inferInsert
export type SlackWorkspaceRow = typeof slackWorkspaces.$inferSelect
export type SlackWorkspaceInsert = typeof slackWorkspaces.$inferInsert
export type SlackUserLinkRow = typeof slackUserLinks.$inferSelect
export type SlackUserLinkInsert = typeof slackUserLinks.$inferInsert
export type SlackChannelConfigRow = typeof slackChannelConfigs.$inferSelect
export type SlackChannelConfigInsert = typeof slackChannelConfigs.$inferInsert
export type DiscordWorkspaceRow = typeof discordWorkspaces.$inferSelect
export type DiscordWorkspaceInsert = typeof discordWorkspaces.$inferInsert
export type DiscordUserLinkRow = typeof discordUserLinks.$inferSelect
export type DiscordUserLinkInsert = typeof discordUserLinks.$inferInsert
export type DiscordChannelConfigRow = typeof discordChannelConfigs.$inferSelect
export type DiscordChannelConfigInsert = typeof discordChannelConfigs.$inferInsert
export type TelegramInstallationRow = typeof telegramInstallations.$inferSelect
export type TelegramInstallationInsert = typeof telegramInstallations.$inferInsert
export type TelegramUserLinkRow = typeof telegramUserLinks.$inferSelect
export type TelegramUserLinkInsert = typeof telegramUserLinks.$inferInsert
export type TelegramChatConfigRow = typeof telegramChatConfigs.$inferSelect
export type TelegramChatConfigInsert = typeof telegramChatConfigs.$inferInsert
export type EmailRecipientRow = typeof emailRecipients.$inferSelect
export type EmailRecipientInsert = typeof emailRecipients.$inferInsert
export type AgentApiKeyRow = typeof agentApiKeys.$inferSelect
export type AgentApiKeyInsert = typeof agentApiKeys.$inferInsert
