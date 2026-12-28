- **A staking wallet on Linux or macOS serves through a socket only you can reach.**
  The wallet's own Tor now reaches the shard server through a socket in
  your account's session directory, which no other account on the
  computer can open, where it used to listen on a local network port.
  Windows keeps the local port. Paired with shekyl-core #2131.
