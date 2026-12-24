- The lock follows shekyl-core #2040, which moves the Unix socket bind
  out of `shekyl-rpc-transport` into a new first-party crate,
  `shekyl-owner-socket`. The lock gains that crate and its edges;
  `shekyl-rpc-transport` drops its direct `rustix` edge. No third-party
  crate is added and no wallet code changes. Paired with shekyl-core
  #2040.
