import { describe, expect, it } from "vitest";
import { catchingUp, catchingUpWords } from "../catchingUp";
import { describeError } from "../errors";
import { sendErrorMessage } from "../../types/send";

const behind = {
  code: "WALLET_BEHIND",
  message: "syncing: 1200 blocks behind — the wallet is catching up with the daemon; ask again when it has",
  data: { wallet_height: 100, daemon_height: 1300, blocks_behind: 1200 },
};
const syncing = { code: "DAEMON_SYNCING", message: "the daemon is still synchronizing" };

describe("catchingUp", () => {
  it("reads the gate's two refusals", () => {
    expect(catchingUp(behind)).toEqual({ kind: "behind", blocksBehind: 1200 });
    expect(catchingUp(syncing)).toEqual({ kind: "node-syncing" });
  });

  it("is null for every other failure", () => {
    expect(catchingUp("No wallet is open")).toBeNull();
    expect(catchingUp(new Error("boom"))).toBeNull();
    expect(catchingUp({ code: "DAEMON_UNREACHABLE", message: "down" })).toBeNull();
    expect(catchingUp(null)).toBeNull();
  });

  it("is null for a WALLET_BEHIND whose count is not a positive whole number", () => {
    expect(catchingUp({ code: "WALLET_BEHIND", message: "x" })).toBeNull();
    expect(catchingUp({ ...behind, data: { blocks_behind: 0 } })).toBeNull();
    expect(catchingUp({ ...behind, data: { blocks_behind: "12" } })).toBeNull();
    expect(catchingUp({ ...behind, data: { blocks_behind: 1.5 } })).toBeNull();
  });
});

describe("catchingUpWords", () => {
  it("says how far the wallet has to go, and that the node is syncing", () => {
    expect(catchingUpWords({ kind: "behind", blocksBehind: 1200 })).toBe(
      "The wallet is catching up with the network: 1,200 blocks to go. This answers once it has.",
    );
    expect(catchingUpWords({ kind: "behind", blocksBehind: 1 })).toContain("1 block to go");
    expect(catchingUpWords({ kind: "node-syncing" })).toBe(
      "Your node is still syncing with the network. The wallet answers once it has caught up.",
    );
  });
});

describe("the shared error readers", () => {
  it("say catching up for the gate's refusals, never the contract's raw sentence", () => {
    expect(describeError(behind)).toContain("1,200 blocks to go");
    expect(sendErrorMessage({ ...behind, reservation: "gone" })).toContain("1,200 blocks to go");
    expect(describeError(syncing)).toContain("Your node is still syncing");
  });

  it("leave every other failure as it was", () => {
    expect(describeError({ code: "DAEMON_UNREACHABLE", message: "down" })).toBe("down");
    expect(sendErrorMessage({ code: "X", message: "m", reservation: "gone" })).toBe("m");
  });
});
