// Runs the resolvers against real SQLite with the real migrations.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { resolvers } from "../src/resolvers";

function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${file}`, "utf8"));
  const prepare = (sql, args = []) => ({
    bind: (...next) => prepare(sql, next),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { db, prepare, batch: async (list) => Promise.all(list.map((s) => s.run())) };
}

const { Query: Q, Mutation: M } = resolvers;
const TOKEN = "t".repeat(40);
let DB, admin, mod, owner, listener;

beforeEach(async () => {
  DB = d1();
  const as = (userId, moderatorToken = null) => ({ env: { DB, RADIO_MODERATOR_TOKEN: TOKEN }, userId, moderatorToken });
  admin = as(null, TOKEN);
  mod = as("mod");
  owner = as("owner");
  listener = as("listener");
  DB.db.exec("INSERT INTO streams (id, owner_id, name, kind, content_type, category) VALUES ('s1','owner','Night','HOT','MUSIC','MUSIC'), ('s2','owner','Day','HOT','MUSIC','MUSIC')");
  await M.addModerator(null, { userId: "mod" }, admin);
});

describe("access", () => {
  it("lets only the token manage moderators, and only moderators see the panel", async () => {
    await expect(M.addModerator(null, { userId: "x" }, mod)).rejects.toThrow("Administrator");
    await expect(Q.adminStats(null, {}, listener)).rejects.toThrow("Moderator access");
    await expect(Q.adminStats(null, {}, mod)).resolves.toMatchObject({ liveStreams: 2 });
    await M.removeModerator(null, { userId: "mod" }, admin);
    await expect(Q.adminStats(null, {}, mod)).rejects.toThrow("Moderator access");
  });
});

describe("moderation", () => {
  it("lists hidden streams", async () => {
    await M.moderateStream(null, { id: "s1", status: "HIDDEN", note: "spam" }, mod);
    const page = await Q.moderationStreams(null, { status: "HIDDEN" }, mod);
    expect(page.items.map((i) => [i.stream.id, i.note, i.locked])).toEqual([["s1", "spam", true]]);
  });

  it("groups reports, most reported first, and resolves a group", async () => {
    await M.reportStream(null, { streamId: "s1", reason: "bad one" }, listener);
    await M.reportStream(null, { streamId: "s2", reason: "bad two" }, listener);
    await M.reportStream(null, { streamId: "s2", reason: "bad too" }, mod);
    const groups = await Q.reportGroups(null, {}, mod);
    expect(groups.map((g) => [g.target.stream.id, g.reports.length])).toEqual([["s2", 2], ["s1", 1]]);
    await expect(M.resolveStreamReports(null, { streamId: "s2" }, mod)).resolves.toBe(2);
    expect(await Q.reportGroups(null, {}, mod)).toHaveLength(1);
  });

  it("lets a moderator delete any message and records it", async () => {
    const message = await M.sendChatMessage(null, { streamId: "s1", body: "rude" }, listener);
    await M.deleteChatMessage(null, { id: message.id }, mod);
    const [entry] = await Q.moderationLog(null, {}, mod);
    expect(entry).toMatchObject({ actor: "mod", action: "DELETE_MESSAGE", note: "listener: rude" });
  });

  it("blocks a banned user and hides their streams", async () => {
    await M.banUser(null, { userId: "owner", reason: "abuse of service" }, mod);
    expect((await Q.moderationStreams(null, { status: "HIDDEN" }, mod)).total).toBe(2);
    await expect(M.sendChatMessage(null, { streamId: "s1", body: "hi" }, owner)).rejects.toThrow("blocked");
    await expect(M.setStreamStatus(null, { id: "s1", status: "LIVE" }, owner)).rejects.toThrow("blocked");
    await M.unbanUser(null, { userId: "owner" }, mod);
    await expect(M.setStreamStatus(null, { id: "s1", status: "LIVE" }, owner)).rejects.toThrow("restricted");
  });

  it("does not ban a moderator", async () => {
    await expect(M.banUser(null, { userId: "mod", reason: "nope" }, admin)).rejects.toThrow("moderator role");
  });
});
