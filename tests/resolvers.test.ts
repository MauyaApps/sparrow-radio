import { describe, expect, it } from "vitest";
import { resolvers, type Context } from "../src/resolvers";

// Every SELECT returns the same row; enough to exercise the access checks.
function context(row: Record<string, unknown>, userId: string | null): Context {
  const statement = {
    bind: () => statement,
    first: async () => row,
    run: async () => ({ meta: { changes: 1 } }),
  };
  return { env: { DB: { prepare: () => statement } as unknown as D1Database }, userId };
}

const hidden = { id: "s1", owner_id: "owner", status: "HIDDEN", moderator_locked: 0, rating_count: 0 };
const { Mutation } = resolvers;
const clientId = "abcdefghijklmnop";

describe("hidden streams", () => {
  it("reject actions from anyone but the owner", async () => {
    const ctx = context(hidden, "stranger");
    const actions = [
      Mutation.joinStream(null, { id: "s1", clientId }, ctx),
      Mutation.heartbeatStream(null, { id: "s1", clientId }, ctx),
      Mutation.leaveStream(null, { id: "s1", clientId }, ctx),
      Mutation.rateStream(null, { id: "s1", value: 5 }, ctx),
      Mutation.sendChatMessage(null, { streamId: "s1", body: "hi" }, ctx),
      Mutation.reportStream(null, { streamId: "s1", reason: "spam" }, ctx),
    ];
    for (const action of actions) await expect(action).rejects.toThrow("Stream not found.");
  });

  it("stay available to the owner", async () => {
    await expect(Mutation.joinStream(null, { id: "s1", clientId }, context(hidden, "owner"))).resolves.toMatchObject({ id: "s1" });
  });
});

describe("moderator lock", () => {
  it("stops the owner from restoring the stream", async () => {
    const ctx = context({ ...hidden, moderator_locked: 1 }, "owner");
    await expect(Mutation.setStreamStatus(null, { id: "s1", status: "LIVE" }, ctx)).rejects.toThrow("moderator");
  });
});
