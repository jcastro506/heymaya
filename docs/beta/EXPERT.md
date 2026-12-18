# Reading the Expert Bench

Use a development environment with dedicated scenario personas. Each run creates fresh, unpaired clones. The bench sends no texts to creators. Real model calls, external reads and draft downloads can still incur costs. Keep the case replies and traces internal.

## Repeat a run

1. Call `eval/expertBench:start` with the same case IDs and options as the comparison run. For a two-case check use `{"ids":["a4-low-post","e5-monetisation"]}`. Omitting `ids` selects the entire bank. Empty, duplicate or unknown selections fail before scheduling.
2. Keep the returned `runId` and the code revision. Cases run in bank order and share conversation history within each persona and tier. Include the earlier turns when testing a follow-up. Default spacing is four minutes, with a one-minute minimum. A slow previous turn can delay the next until twelve minutes after it started.
3. Read `eval/expertBench:scorecard` for that `runId`. Without an ID it selects the most recently registered run, which may still be running. Compare the same case IDs, revision, rubric, harness version, pilot setting and model mode. Record any source changes. Draft labels and synthetic judges cannot establish readiness for release.

## Read the whole cohort

- Report `completed / total`, `truthPassed / total`, `tonePassed / total` and `bothPassed / total` together. A completed case can fail. `complete` requires a reply, checks and both judgments for every planned case.
- `passed` is the older name for `truthPassed`. Tone includes the deterministic checks. `bothPassed` counts only cases that passed both. Check `truthJudged` and `toneJudged` for actual coverage. `falseClaimCases` covers judged responses only and is unknown without a truth judgment.
- Missing, pending, running, duplicate, errored, silent and partly judged cases stay in the denominator. A missing judgment is `null`. A valid rejection or abstention ends that judge's evaluation. A failed or malformed response can use the existing fallback once. Older runs without a saved case list have an unknown total and incomplete history.

## Inspect an apparent factual error

Check the target permalink, metric, observation date and reply date. A historical source's review date does not establish current eligibility. Successful tool results reach both judges. The truth judge receives the fuller account context. Failed lookups, ledger entries and a critic's drafts supply no factual support.

Read each case's `sources` and judge attempts before assigning blame. An absent trace leaves tool use unknown. A trace may contain a shorter excerpt than the writer saw. Oversized evidence fields are omitted as whole fields. The judge can abstain when missing evidence blocks a decision. A successful numeric check alone cannot establish that the number describes the right metric or creator.
