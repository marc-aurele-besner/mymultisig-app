import { eq } from 'drizzle-orm'

import type { NeonHttpDatabase } from 'drizzle-orm/neon-http'

import { telegramInstallations } from '../db/schema'
import type { TelegramInstallationRow } from '../db/schema'

// DB helpers for the telegram_installations table. The route handlers
// at src/pages/api/telegram/installations*.ts delegate the lookup and
// the "deactivate all" rotation step here so the route files stay
// focused on HTTP wiring.

export const findActiveInstallation = async (
  db: NeonHttpDatabase<any>
): Promise<TelegramInstallationRow | null> => {
  const rows = await db
    .select()
    .from(telegramInstallations)
    .where(eq(telegramInstallations.isActive, true))
    .limit(1)
  return rows[0] ?? null
}

// Flip every active row to inactive, returning the rows that were
// deactivated. The query is not run here: the POST handler batches it with
// the new insert, so both happen in one transaction and the partial unique
// index on is_active=true accepts the new row.
export const deactivateAllInstallations = (db: NeonHttpDatabase<any>) =>
  db
    .update(telegramInstallations)
    .set({ isActive: false, updatedAt: new Date() })
    .where(eq(telegramInstallations.isActive, true))
    .returning()

// UUID-shape guard for the [id] path param. parseIdParam from
// src/lib/api/middleware.ts only ensures the param is a non-empty string;
// this is the stricter check the route applies before hitting the DB.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isInstallationId = (raw: string | null | undefined): raw is string => {
  if (raw == null || raw === '') return false
  return UUID_RE.test(raw)
}
