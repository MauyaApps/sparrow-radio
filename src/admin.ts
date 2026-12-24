// Moderation API behind the /admin page.
import { GraphQLError } from "graphql";
import { clampPaging } from "./query";
import {
  badInput, forbidden, isAdmin, isModerator, requireModerator, toStream,
  type Context, type StreamRow,
} from "./core";

const LIVE_LISTENERS =
  "(SELECT COUNT(*) FROM stream_presence p WHERE p.stream_id = streams.id AND julianday(p.last_seen_at) > julianday('now', '-90 seconds'))";
const OPEN_REPORTS =
  "(SELECT COUNT(*) FROM stream_reports r WHERE r.stream_id = streams.id AND r.resolved_at IS NULL)";
const SELECT_STREAM = `SELECT streams.*, ${LIVE_LISTENERS} AS listeners, ${OPEN_REPORTS} AS open_reports FROM streams`;

type AdminRow = StreamRow & { moderation_note: string; open_reports: number };

const toModerationStream = (r: AdminRow) => ({
  stream: toStream(r),
  note: r.moderation_note,
  locked: r.moderator_locked === 1,
  openReports: r.open_reports,
});

const limitOf = (n?: number | null) => Math.min(Math.max(Math.trunc(n ?? 50) || 50, 1), 200);
const actorOf = (ctx: Context) => ctx.userId ?? "token";

export function logAction(ctx: Context, action: string, targetId: string, note = "") {
  return ctx.env.DB.prepare(
    "INSERT INTO moderation_log (id, actor, action, target_id, note) VALUES (?, ?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), actorOf(ctx), action, targetId, note);
}

function userIdArg(value: string): string {
  const id = value.trim();
  if (!id || id.length > 200) badInput("Invalid user id.");
  return id;
}

async function requireAdmin(ctx: Context) {
  if (!(await isAdmin(ctx))) forbidden("Administrator token required.");
}

interface Filters {
  status?: string | null;
  category?: string | null;
  ownerId?: string | null;
  text?: string | null;
  page?: number | null;
  pageSize?: number | null;
}

export const adminResolvers = {
  Query: {
    me: async (_: unknown, __: unknown, ctx: Context) => ({
      userId: ctx.userId,
      isModerator: await isModerator(ctx),
      isAdmin: await isAdmin(ctx),
    }),

    adminStats: async (_: unknown, __: unknown, ctx: Context) => {
      await requireModerator(ctx);
      return ctx.env.DB.prepare(
        `SELECT
          (SELECT COUNT(*) FROM streams WHERE status = 'LIVE') AS liveStreams,
          (SELECT COUNT(*) FROM streams WHERE status <> 'LIVE') AS restrictedStreams,
          (SELECT COUNT(*) FROM stream_presence WHERE julianday(last_seen_at) > julianday('now', '-90 seconds')) AS listeners,
          (SELECT COUNT(*) FROM stream_reports WHERE resolved_at IS NULL) AS openReports,
          (SELECT COUNT(*) FROM banned_users) AS bannedUsers`,
      ).first();
    },

    moderationStreams: async (_: unknown, a: Filters, ctx: Context) => {
      await requireModerator(ctx);
      const where: string[] = [];
      const binds: (string | number)[] = [];
      if (a.status) { where.push("status = ?"); binds.push(a.status); }
      if (a.category) { where.push("category = ?"); binds.push(a.category); }
      if (a.ownerId?.trim()) { where.push("owner_id = ?"); binds.push(a.ownerId.trim()); }
      const text = (a.text ?? "").trim().slice(0, 100);
      if (text) {
        const like = `%${text.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
        where.push("(name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
        binds.push(like, like);
      }
      const sql = where.length ? ` WHERE ${where.join(" AND ")}` : "";
      const { page, pageSize, offset } = clampPaging(a.page, a.pageSize);
      const [rows, count] = await Promise.all([
        ctx.env.DB.prepare(`${SELECT_STREAM}${sql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
          .bind(...binds, pageSize, offset).all<AdminRow>(),
        ctx.env.DB.prepare(`SELECT COUNT(*) AS total FROM streams${sql}`).bind(...binds).first<{ total: number }>(),
      ]);
      return { items: rows.results.map(toModerationStream), total: count?.total ?? 0, page, pageSize };
    },

    reportGroups: async (_: unknown, a: { limit?: number | null }, ctx: Context) => {
      await requireModerator(ctx);
      const streams = await ctx.env.DB.prepare(
        `${SELECT_STREAM} WHERE ${OPEN_REPORTS} > 0 ORDER BY open_reports DESC, created_at ASC LIMIT ?`,
      ).bind(limitOf(a.limit)).all<AdminRow>();
      return Promise.all(streams.results.map(async (row) => {
        const reports = await ctx.env.DB.prepare(
          "SELECT id, stream_id AS streamId, user_id AS userId, reason, created_at AS createdAt FROM stream_reports WHERE stream_id = ? AND resolved_at IS NULL ORDER BY created_at ASC LIMIT 50",
        ).bind(row.id).all();
        return { target: toModerationStream(row), reports: reports.results };
      }));
    },

    moderators: async (_: unknown, __: unknown, ctx: Context) => {
      await requireModerator(ctx);
      const rows = await ctx.env.DB.prepare(
        "SELECT user_id AS userId, created_at AS createdAt FROM moderators ORDER BY created_at",
      ).all();
      return rows.results;
    },

    bannedUsers: async (_: unknown, __: unknown, ctx: Context) => {
      await requireModerator(ctx);
      const rows = await ctx.env.DB.prepare(
        "SELECT user_id AS userId, reason, created_at AS createdAt FROM banned_users ORDER BY created_at DESC LIMIT 200",
      ).all();
      return rows.results;
    },

    moderationLog: async (_: unknown, a: { limit?: number | null }, ctx: Context) => {
      await requireModerator(ctx);
      const rows = await ctx.env.DB.prepare(
        "SELECT id, actor, action, target_id AS targetId, note, created_at AS createdAt FROM moderation_log ORDER BY created_at DESC, rowid DESC LIMIT ?",
      ).bind(limitOf(a.limit)).all();
      return rows.results;
    },
  },

  Mutation: {
    resolveStreamReports: async (_: unknown, a: { streamId: string }, ctx: Context) => {
      await requireModerator(ctx);
      const result = await ctx.env.DB.prepare(
        "UPDATE stream_reports SET resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE stream_id = ? AND resolved_at IS NULL",
      ).bind(a.streamId).run();
      const changes = result.meta.changes ?? 0;
      if (changes) await logAction(ctx, "RESOLVE_REPORTS", a.streamId).run();
      return changes;
    },

    addModerator: async (_: unknown, a: { userId: string }, ctx: Context) => {
      await requireAdmin(ctx);
      const id = userIdArg(a.userId);
      await ctx.env.DB.batch([
        ctx.env.DB.prepare("INSERT OR IGNORE INTO moderators (user_id) VALUES (?)").bind(id),
        logAction(ctx, "ADD_MODERATOR", id),
      ]);
      return true;
    },

    removeModerator: async (_: unknown, a: { userId: string }, ctx: Context) => {
      await requireAdmin(ctx);
      const id = userIdArg(a.userId);
      await ctx.env.DB.batch([
        ctx.env.DB.prepare("DELETE FROM moderators WHERE user_id = ?").bind(id),
        logAction(ctx, "REMOVE_MODERATOR", id),
      ]);
      return true;
    },

    // Also hides and locks the user's live streams. Unbanning does not restore them.
    banUser: async (_: unknown, a: { userId: string; reason: string }, ctx: Context) => {
      await requireModerator(ctx);
      const id = userIdArg(a.userId);
      const reason = a.reason.trim();
      if (reason.length < 3 || reason.length > 500) badInput("Reason must be 3-500 characters.");
      const moderator = await ctx.env.DB.prepare("SELECT 1 AS yes FROM moderators WHERE user_id = ?").bind(id).first();
      if (moderator) {
        throw new GraphQLError("Remove the moderator role before banning.", { extensions: { code: "FORBIDDEN" } });
      }
      await ctx.env.DB.batch([
        ctx.env.DB.prepare(
          "INSERT INTO banned_users (user_id, reason) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET reason = excluded.reason",
        ).bind(id, reason),
        ctx.env.DB.prepare(
          "UPDATE streams SET status = 'HIDDEN', moderator_locked = 1, moderation_note = ? WHERE owner_id = ? AND status = 'LIVE'",
        ).bind(reason, id),
        logAction(ctx, "BAN", id, reason),
      ]);
      return true;
    },

    unbanUser: async (_: unknown, a: { userId: string }, ctx: Context) => {
      await requireModerator(ctx);
      const id = userIdArg(a.userId);
      await ctx.env.DB.batch([
        ctx.env.DB.prepare("DELETE FROM banned_users WHERE user_id = ?").bind(id),
        logAction(ctx, "UNBAN", id),
      ]);
      return true;
    },
  },
};
