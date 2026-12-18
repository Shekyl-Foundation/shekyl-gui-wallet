/**
 * A short reading of an address: the network prefix, six characters,
 * and the last six (`tshekyl123456...123456`). The prefix runs up to
 * the `1` that ends it. A string too short to hide anything is returned
 * whole. Copy and the QR code still carry the whole address.
 */
const HEAD = 6;
const TAIL = 6;

export function abbreviatedAddress(full: string): string {
  const sep = full.indexOf("1");
  if (sep <= 0) {
    if (full.length <= HEAD + TAIL) return full;
    return `${full.slice(0, HEAD)}...${full.slice(-TAIL)}`;
  }
  if (full.length <= sep + HEAD + TAIL) return full;
  return `${full.slice(0, sep + HEAD)}...${full.slice(-TAIL)}`;
}

/**
 * The address prefix each network's addresses start with, as core spells
 * it (`shekyl-network`'s `classical` prefix), keyed by core's network name.
 */
const ADDRESS_PREFIX: Readonly<Record<string, string>> = {
  mainnet: "shekyl",
  testnet: "tshekyl",
  stagenet: "sshekyl",
  regtest: "rshekyl",
};

/**
 * What an empty address field shows: the start of an address on the
 * network the wallet is on. While that network is not yet known the
 * field names what it wants instead, so it never suggests another
 * network's prefix.
 */
export function addressPlaceholder(network: string | null | undefined): string {
  const prefix = network ? ADDRESS_PREFIX[network] : undefined;
  return prefix ? `${prefix}1...` : "Paste an address";
}
