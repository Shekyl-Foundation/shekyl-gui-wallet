- **A pull request's CHANGELOG entry is a file of its own until the
  release cut.** Every pull request wrote its line at the top of
  `[Unreleased]`, so any two open ones conflicted there, and each merge
  sent the others back for a merge of `dev` and a full CI run. An entry
  is now a new file under `docs/changelog.d/`, named after the branch, as
  in shekyl-core; the release cut moves the entries into the CHANGELOG.
