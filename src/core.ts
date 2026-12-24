// Shared types and access checks.
import { GraphQLError } from "graphql";

export interface Env {
  DB: D1Database;
  ALLOW_DEV_AUTH?: string;
  ACCOUNT_PUBLIC_KEY?: string;
  ACCOUNT_ISSUER?: string;
  RADIO_MODERATOR_TOKEN?: string;
}

export interface Context {
  env: Env;
  /** Sparrow account id of the caller, or null when anonymous. */
  userId: string | null;
  moderatorToken?: string | null;
}

export interface StreamRow {
  id: string;
  owner_id: string;
  name: string;
  kind: string;
  content_type: string;
  category: string;
  conversation_topic: string | null;
  is_conversation: number;
  description: string;
  source_url: string | null;
  listeners: number;
  rating_sum: number;
  rating_count: number;
  created_at: string;
  status?: string;
  moderator_locked?: number;
}

export const toStream = (r: StreamRow) => ({
  id: r.id,
  ownerId: r.owner_id,
  name: r.name,
  kind: r.kind,
  contentType: r.content_type,
  category: r.category,
  conversationTopic: r.conversation_topic,
  isConversation: r.is_conversation === 1,
  description: r.description,
  sourceUrl: r.source_url,
  listeners: r.listeners,
  rating: r.rating_count > 0 ? Math.round((r.rating_sum / r.rating_count) * 10) / 10 : 0,
  status: r.status ?? "LIVE",
  createdAt: r.created_at,
});

export function requireUser(ctx: Context): string {
  if (!ctx.userId) throw new GraphQLError("Sign in with your Sparrow account.", {
    extensions: { code: "UNAUTHENTICATED" },
  });
  return ctx.userId;
}

/** The shared secret is the administrator: it manages moderator accounts. */
export async function isAdmin(ctx: Context): Promise<boolean> {
  const expected = ctx.env.RADIO_MODERATOR_TOKEN;
  const provided = ctx.moderatorToken;
  if (!expected || expected.length < 32 || expected.length > 512 || !provided || provided.length > 512) {
    return false;
  }
  const encoder = new TextEncoder();
  const [expectedHash, providedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
  ]);
  const a = new Uint8Array(expectedHash);
  const b = new Uint8Array(providedHash);
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i]! ^ b[i]!;
  return mismatch === 0;
}

export async function isModerator(ctx: Context): Promise<boolean> {
  if (await isAdmin(ctx)) return true;
  if (!ctx.userId) return false;
  return Boolean(await ctx.env.DB.prepare("SELECT 1 AS yes FROM moderators WHERE user_id = ?").bind(ctx.userId).first());
}

export function forbidden(message: string): never {
  throw new GraphQLError(message, { extensions: { code: "FORBIDDEN" } });
}

export function badInput(message: string): never {
  throw new GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } });
}

export async function requireModerator(ctx: Context): Promise<void> {
  if (!(await isModerator(ctx))) forbidden("Moderator access required.");
}

/** A signed-in user who is not banned. */
export async function requireActiveUser(ctx: Context): Promise<string> {
  const userId = requireUser(ctx);
  const ban = await ctx.env.DB.prepare("SELECT 1 AS banned FROM banned_users WHERE user_id = ?")
    .bind(userId).first<{ banned?: number }>();
  if (ban?.banned) forbidden("Your account is blocked on Sparrow Radio.");
  return userId;
}
