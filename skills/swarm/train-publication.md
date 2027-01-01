# Swarm train publication

Role: root. Lane: core. Load when: publishing a swarm train.

## Publication

The workflow never pushes, publishes or merges to a protected branch. Root does, under `doctrine:git-publication`:

1. First prove every platform this computer can, for example Linux in a container. The rest is in `unproven`.
2. Push the train and open **one** pull request per repository that lists the forests and node IDs. In a repository with release trains it is the release branch, or goes into the open one.
3. A red run: collect all failing jobs, `doctrine:triage-ci`, one repair, a delta critic, an auditor for security files, one push. A repair makes a new head and so one more run. Rerun failed jobs alone only for flakes and dead runners. Record each run with `mark remote <repo>-<n> --state <state> --sha <sha>` and report the number.

**Remote CI at joins (swarm only).** Pass `remoteChecks: true`. While the run works, root repeats `next-join --state <state> --after <n> --wait 540`, pushes that commit to the train's draft pull request, cancels the superseded run, and records it: `mark remote <repo>-<n> --state <state> --sha <sha> --file <JSON { failures: [{ test, signature, cause }] }>`. When not every job ran to its end (cancelled or partly run), add `--partial yes`: its failures are repaired, and it ends no earlier failure. The next join takes each run once, and its failures are repaired. `needsRemoteRun` names repairs that only a later remote run can prove. Push no joined state that shows `securityPending`: it holds security code or a security repair without an audit, an open finding of an auditor, or a forest whose critic has not finished.

**"Then ship it"** covers push, merge and release only for the project the owner said it about, under the ordinary release gates. Without it the run ends with a finished, reviewed train.
