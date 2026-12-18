import { describe, expect, it } from "vitest";
import { abbreviatedAddress, addressPlaceholder } from "../addressDisplay";

describe("abbreviatedAddress", () => {
  it("keeps the network prefix, six characters, and the last six", () => {
    const address = `tshekyl1${"a".repeat(30)}zzzzzz`;
    expect(abbreviatedAddress(address)).toBe("tshekyl1aaaaa...zzzzzz");
  });

  it("uses the end of the whole address, past the first segment", () => {
    const address = `tshekyl1${"a".repeat(20)}/tskpq1bbbbbb/tskpq2cccccc`;
    expect(abbreviatedAddress(address)).toBe("tshekyl1aaaaa...cccccc");
  });

  it("leaves a short address whole", () => {
    expect(abbreviatedAddress("shekyl1test")).toBe("shekyl1test");
    expect(abbreviatedAddress("SKL1test...")).toBe("SKL1test...");
  });
});

/**
 * **An empty address field shows the start of an address on the wallet's
 * network, with core's prefixes.** Testnet's is "tshekyl", not mainnet's
 * "shekyl"; an unknown network names no prefix. Red edit: return
 * "shekyl1..." whatever the network.
 */
describe("addressPlaceholder", () => {
  it.each([
    ["mainnet", "shekyl1..."],
    ["testnet", "tshekyl1..."],
    ["stagenet", "sshekyl1..."],
    ["regtest", "rshekyl1..."],
  ])("%s addresses start %s", (network, placeholder) => {
    expect(addressPlaceholder(network)).toBe(placeholder);
  });

  it.each([[null], [undefined], [""], ["fakenet"]])("%s names no prefix", (network) => {
    expect(addressPlaceholder(network)).toBe("Paste an address");
  });
});
