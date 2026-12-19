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
 * **An empty address field shows the start of an address with the prefix
 * core gave the status.** Testnet's "tshekyl" reads "tshekyl1..."; with no
 * prefix yet it names no network. Red edit: return "shekyl1..." whatever
 * the prefix.
 */
describe("addressPlaceholder", () => {
  it.each([
    ["shekyl", "shekyl1..."],
    ["tshekyl", "tshekyl1..."],
    ["sshekyl", "sshekyl1..."],
  ])("%s addresses start %s", (prefix, placeholder) => {
    expect(addressPlaceholder(prefix)).toBe(placeholder);
  });

  it.each([[null], [undefined], [""]])("%s names no prefix", (prefix) => {
    expect(addressPlaceholder(prefix)).toBe("Paste an address");
  });
});
