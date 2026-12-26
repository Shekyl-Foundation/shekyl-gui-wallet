- **The estate gate holds this repository to the rules that govern it**
  (the GUI half of shekyl-core #2071; ruled 2026-12-25). The gate's
  script is copied again from shekyl-core, and the two workflow steps
  that run it pass `--repo gui`. A rule whose `repos:` list leaves the
  GUI out is no longer required here; a copy that is present must still
  be exact. No rule is removed.
