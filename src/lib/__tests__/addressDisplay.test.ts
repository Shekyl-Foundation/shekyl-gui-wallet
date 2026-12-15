import { describe, expect, it } from "vitest";
import { abbreviatedAddress } from "../addressDisplay";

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
