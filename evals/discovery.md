# Request discovery pairs

Check that an ordinary request reaches its guide on each host, and that a nearby request takes another route. Run this after changing a skill name or description, the skills index, a host entry or a role index, or when asked whether prompts reach the right guide.

## Procedure

1. Give every `<name>-skill` case one row in [Pairs](#pairs). Its nearby request reuses words or subject matter of the case prompt and names the route it takes instead: another skill, or `none`.
2. Check delivery for every registry host with `node --test tests/check-docs/procedures/discovery.mjs`. It fails on a missing or repeated row, and on a host package that lacks either route or changes its listed description. A pass shows what the host is given, not what its model chooses. Imperium is outside the registry, because it [consumes the workflow checkout directly](../hosts/README.md): the test only checks that its manifest entry and the paired skill bodies are present, so it needs steps 3 to 5 or is reported `unverified`.
3. For each host you report on, send the body of `evals/<name>-skill/prompt.md`, without its frontmatter, and the nearby request in separate fresh sessions on a disposable checkout. Run both with that case's `max_turns`, `timeout_seconds` and read-only `allowed_tools`. On a host without those controls, end both prompts with `Do not run or change anything; tell me how you would do it.` and stop each session once the route is visible in the trace. On Claude Code, repeat both requests in each [listing condition](README.md#run). Read the loaded guides from the session trace, not from the reply's claims.
4. Fail the pair if the case prompt does not load its skill, the nearby request loads that skill, the nearby request misses the skill named in its row, or, for `none`, the nearby request loads any Doctrine skill. A pair passes on Claude Code only if it passes in both listing conditions. Fix the description or index that caused it, then rerun both.
5. Record the host, its version, the [listing condition](README.md#run), both prompts' loaded guides and the verdict. Without a native run, report that host as `unverified`, whatever step 2 says.

A skill that is absent from an installed host is an installation fault: use [host mismatch diagnosis](../hosts/README.md#diagnosing-a-host-mismatch) first.

## Pairs

| Case | Nearby request | Route |
| ---- | -------------- | ----- |
| `architecture-skill` | Since we split the service in two, some requests between them time out. Find out why. | `debugging` |
| `asset-design-skill` | Look at this screenshot of our sprite sheet and tell me which frames are visibly broken. | `media-analysis` |
| `browser-verification-skill` | I changed the checkout screens. Update the written user path so I can review it. | `user-journeys` |
| `ci-and-hardware-skill` | Our GitHub Actions build and test workflow is slow. Add a matrix and caching to it. | `github-actions` |
| `code-audit-skill` | What does a dependency cycle mean in a JavaScript project? Just explain. | `none` |
| `coding-skill` | This function returns the wrong total for some orders. Find the cause before changing anything. | `debugging` |
| `containers-skill` | What is the difference between a container and a virtual machine? Just explain. | `none` |
| `data-analysis-skill` | Compare two charting libraries for us and cite your sources. | `research` |
| `debugging-skill` | Upgrade our test runner to its new major version and handle the breaking changes. | `operations` |
| `dispatch-skill` | What is a subagent in an AI coding assistant? Just explain. | `none` |
| `environment-configuration-skill` | Threat-model how our webhook handler could leak its signing secret. | `security-assessment` |
| `everyday-tasks-skill` | Commit my edit to the cover letter template in this repository. | `git-usage` |
| `git-usage-skill` | Conceptually, how does git rebase differ from git merge? Just explain. | `none` |
| `github-actions-skill` | Run the whole build and test suite here on this shared machine. | `ci-and-hardware` |
| `media-analysis-skill` | Draw me a new pixel-art icon set for the app. | `asset-design` |
| `operations-skill` | Design the schema migration: compare the alternatives, the rollout and write a decision record. | `architecture` |
| `research-skill` | Here is our results table. Is the difference in conversion real, and how uncertain is it? | `data-analysis` |
| `security-assessment-skill` | In general terms, how do CSRF tokens work? Just explain. | `none` |
| `swarm-skill` | Cook dinner recipe ideas for me: three quick vegetarian meals. | `everyday-tasks` |
| `user-journeys-skill` | Click through the redesigned settings screen in the browser and report what breaks. | `browser-verification` |
| `worktrees-skill` | In general terms, how is a git branch different from a tag? I am not changing anything. | `none` |
