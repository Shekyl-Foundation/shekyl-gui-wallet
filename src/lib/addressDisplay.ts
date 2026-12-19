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

/** Where an address's prefix ends: Bech32's separator. */
const PREFIX_SEPARATOR = "1";

/**
 * What an empty address field shows: the start of an address on the
 * wallet's network, from the prefix core gives the wallet status. While
 * that is not yet known the field names what it wants instead, so it
 * never suggests another network's prefix.
 */
export function addressPlaceholder(prefix: string | null | undefined): string {
  return prefix ? `${prefix}${PREFIX_SEPARATOR}...` : "Paste an address";
}
