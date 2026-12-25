# Contributing

open-vod is written spec-first: behaviour is described in Gherkin under [`bdd/features/`](bdd/features) before it is coded.

## Proposing a change

1. For anything larger than a small fix, open an issue or comment on one from the [roadmap](https://github.com/1112145/open-vod/issues/1) first.
2. Change or add the `.feature` scenarios first. Give each scenario exactly one milestone tag (`@v0.1`, `@v0.2`, …) and keep the area tags of its file. Remove `@planned` from those you build. [`bdd/README.md`](bdd/README.md) explains the conventions.
3. Write the code until those scenarios pass, then open a pull request that links the issue.

Larger design decisions are recorded as ADRs in [`docs/adr/`](docs/adr).

## Developer Certificate of Origin

Every commit in a pull request must be signed off:

```sh
git commit -s
```

This adds a line such as `Signed-off-by: Your Name <you@example.com>`. By adding it you certify the [Developer Certificate of Origin 1.1](https://developercertificate.org/): you wrote the change, or otherwise have the right to submit it under the project's licenses.

There is no CLA. You keep the copyright of your work, and it is licensed under the license of the files you change: AGPL-3.0-only for the server side, MIT for the player and the client libraries. See the License section of the [README](README.md#license).
