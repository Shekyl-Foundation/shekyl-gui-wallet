# Shard preview cutover (ArchivalEngine Stage 5)

The Staking page and the Shards page show the chain's frozen archives.
Both compose `ShardCoverageGallery`: `list_shards` is the node's coverage,
and each card's picture is `get_shard_view` for that shard. There is no
sample set on either page.

## Current state

| Surface | Implementation |
|---------|------------------|
| Rust renderer | `shekyl-core/rust/shekyl-shard-visual` — candidate.v1 compositor |
| Tauri commands | `list_shards`, `get_shard_view` |
| UI | `ShardCoverageGallery` on the Shards page and, as a section, on Staking |
| Data source | The node's `shard_coverage`, then the shard's own aggregate |
| Cache | `{per-account root}/shekyl-gui-wallet/shard-visual/{digest}_{size}.png` (none without a root: drawn per view) |

## Shards page (operator gallery)

The sidebar **Shards** page is not this Staking-tab preview. It speaks two
commands:

- `list_shards` (app shell, `command_surface.conf`) → daemon
  `shard_coverage` (no Tor, no bodies). `expected_profit_atomic`
  on each row is a decimal string of atomic units so values above 2^53 stay
  exact, or `null` when the node has not estimated it; the gallery sums and
  formats with BigInt, and shows a sum only when every selected shard has an
  estimate.
- `get_shard_view` — the wallet contract's method of that name
  (`wallet_rpc.yaml` 0.11.0, shekyl-core `docs/design/SHARD_VIEW_FETCH.md`
  SV-D), adapted in `src-tauri/src/shard_coverage.rs`. The wallet's daemon
  **fetches the shard's archival body from a holder**, verifies it, and
  answers the aggregate (`ShardView`: counts, `shard_hash` — the SV-D1 view
  hash, a fold over the archival bytes, distinct from the challenge hash —
  `archival_len`, `time_range_seconds`, `close_height`). The GUI draws
  candidate.v1 from that aggregate with `shekyl-shard-visual` and caches the
  PNG under `shekyl-gui-wallet/shard-visual/` in the per-account root
  (`shard_visual::cache_dir_in`) keyed on shard id, view hash and
  size (a reorg that rewrites the shard changes the hash, so it misses); the
  wire type is `ShardViewRender { view, png_base64, recipe, cache_key }`.
  The command fails closed if the reply's `shard_id` does not match the
  request, or its hash is not 32 bytes of hex: both are
  `DAEMON_PROTOCOL_VIOLATION`, never a render. Every view request is a real
  fetch on the network — that traffic is the point — so the card asks only
  when it is visible or selected, never on page mount.

The contract's refusals are each a card state (rule 82), read off the
`ContractError.code` the command rejects with: `SHARD_STILL_OPEN` (the shard
is still being written; a clock), `SHARD_NOT_FINAL` (closed, and final from a
later block), `SHARD_NO_HOLDER` (nobody has bonded it), `SHARD_UNAVAILABLE`
(no holder served it this time), `SHARD_VIEW_BUSY` (the node is fetching
another shard), `SHARD_NODE_TOR_DOWN` (the node's own Tor is down, so no
holder was asked), each of those five with a retry button that does not
toggle selection, and
`SHARD_VIEW_NOT_OFFERED` (`data.cause` is `restricted` — the wallet's daemon
serves the view only on its unrestricted listener — or `skeleton_absent`).
Anything else is a fault with the wallet's sentence as the title. No state
is an empty frame, and a refused view is never cached.

The GUI never fetches shard bodies itself. Selection is session state (you
pick; the network does not assign). Picks that leave the latest coverage
list are dropped. The gallery panel (`ShardCoverageGallery`) owns the
coverage fetch and fail-closed render; it mounts a window of cards
(`GALLERY_PAGE_SIZE`) with Show more, so a long frozen set does not create
one observer per row. The Staking page mounts the same gallery as a
section, so the archives a person sees there are these rows.

## Stage 5 cutover checklist — SUPERSEDED

The checklist below was the plan while the Staking tab still drew
embedded fixtures. That path is gone: the page uses the gallery, and
`list_shard_preview_fixtures` / `render_shard_preview` are not commands.
The steps are the record of the plan, not work that remains. What landed
is the gallery: coverage from the node, and a picture from
`get_shard_view`. The fixture command names and their request types are
not part of the wallet. `shekyl-shard-visual`'s embedded regimes remain
available to that crate's own tests; this wallet does not list them.

## Related specs

- `shekyl-core/docs/V3_SHARD_VISUALIZATION.md` — candidate.v1 compositor spec
- `shekyl-dev/visualization/` — Python explorer reference implementation
