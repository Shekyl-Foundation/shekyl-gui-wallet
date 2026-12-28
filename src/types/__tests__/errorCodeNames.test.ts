import { describe, expect, it } from "vitest";
// shekyl-core's generated names table, from the checkout beside this one
// (CI clones it to `../shekyl-core` before the frontend tests run).
import namesTable from "../../../../shekyl-core/docs/generated/wallet_rpc_names.tsv?raw";

/** Every source file the page ships: tests are not read. */
const SOURCES = import.meta.glob<string>("../../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });

/** The spelling of a wallet RPC error code's name: upper case, `_`-joined. */
const CODE_NAME = /"([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)"/g;

function isTest(path: string): boolean {
  return path.includes("/__tests__/") || /\.test\.tsx?$/.test(path);
}

/** Each name the table lists as an error code (`error\tcode\t\tNAME`). */
function tableCodes(table: string): Set<string> {
  const codes = new Set<string>();
  for (const line of table.split("\n")) {
    const [kind, segment, , name] = line.split("\t");
    if (kind === "error" && segment === "code" && name) codes.add(name);
  }
  return codes;
}

/** Each code name a shipped source file spells, with the files that spell it. */
function namesRead(): Map<string, string[]> {
  const read = new Map<string, string[]>();
  for (const [path, text] of Object.entries(SOURCES)) {
    if (isTest(path)) continue;
    for (const [, name] of text.matchAll(CODE_NAME)) {
      read.set(name, [...(read.get(name) ?? []), path]);
    }
  }
  return read;
}

describe("the wallet RPC error names the page reads", () => {
  /**
   * **Every error code name the page compares against is one the wallet
   * contract answers with.** The page reads a refusal's `code` as a string,
   * so a name the contract renamed would stop matching without a compile
   * error. Every upper-case `_`-joined string in a shipped source file must
   * be an `error code` row of shekyl-core's names table. Red edit: put
   * `SHARD_NOT_FINAL` back in `types/shards.ts`.
   */
  it("is every one a code in shekyl-core's names table", () => {
    const codes = tableCodes(namesTable);
    const read = namesRead();
    // The subjects exist: the table lists codes and the page reads some.
    expect(codes.size).toBeGreaterThan(100);
    expect(read.size).toBeGreaterThan(10);
    const unknown = [...read].filter(([name]) => !codes.has(name)).map(([name, paths]) => `${name} (${paths.join(", ")})`);
    expect(unknown).toEqual([]);
  });

  it("reads the table the way it is written", () => {
    expect(tableCodes("error\tcode\t\tWALLET_CLOSED\nerror\tdata\tfile\tcurve-tree\n")).toEqual(new Set(["WALLET_CLOSED"]));
  });
});
