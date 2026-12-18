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

## Harness 3

Harness 2 looked for a video observation in the latest prediction. Maya can use an observed opening in a fallback without predicting performance. A missing observation in an older scorecard can therefore reflect missing judge input. Compare results within a harness version and rerun the same cases on version 3 before attributing a change to the product. The rubric, failure gates and retry rules are unchanged.

For an unpaired local expert clone, the link handler can return the card used for this reply directly to the bench. The bench checks the inbound message ID, author and video ID, then supplies bounded observation fields to both judges. The trace keeps no new copy of the raw card. A historical watch alone cannot establish that this answer used it. A draft prediction must match the actual attached file and turn.

Read `sources.watchSupplied` as whether both judges received a video observation. A true value can include a reused watch. It says nothing about whether the observation is accurate or when the clip was downloaded. A false value means the observation field was empty or omitted. Older runs have no such signal. Draft edit notes and successful tool results remain separate evidence.

Each reply row goes through the same bubble splitter as phone delivery. The judges, checks and displayed reply see the texts in order, separated by blank lines. Literal dashes within a text stay intact. The scorecard still limits its reply preview to 600 characters.

## Harness 4

The draft feedback path stores a watch on the attachment and can answer without making a prediction. In older runs this left judges without the scene observations. For a newly attached draft in the current case, version 4 first checks that message's creator, file, direction, timestamps, expiry, withdrawal and memory controls. Only a short list of observation fields and up to six scene descriptions are supplied. The existing prediction path remains for a draft without a saved watch. No additional copy of the file or raw watch is added to the scorecard.

For links, `sources.linkedReadingSupplied` reports whether the judges received the observed view count for that specific post and turn. It is independent of `sources.watchSupplied`. A view count cannot establish what someone saw or heard. Older runs can lack either field.

Keep the legacy draft labels visible. B7 asks for three captions and sound recommendations even on a silent upload or a request only for feedback and a caption. Today Maya gives a first reaction to an unprompted clip and saves music searches for someone who asks. Compare the draft scores with the [actual product behavior](DRAFTS.md) and inspect any unsupported detail separately. The scoring rubric and its checks did not change with this evidence update.
