# Reading the creator pilot

Sign in at `/ops` with a Clerk account allowed by [operator access](OPERATIONS.md). Check the environment in the header. The [console](../../app/ops/page.tsx) reads aggregate results on request. No message review, account export or analytics service is needed.

## Check Messages before new invitations

In **Messages**, choose **Check phone line**. This reads Linq’s directory for the configured lines and sends no text. The page shows the most restrictive signal, a timestamp and known reasons. It omits phone numbers, message content and free-form provider text. Opening the page only reads the saved result.

Each successful [check](../../convex/ops.ts) is shared for 15 minutes. Concurrent checks share a single request. After a failed request, wait one minute and try again. A failed check leaves prior warnings visible. If the result is incomplete, old, or anything other than healthy, hold invitations. Confirm delivery on an authorized phone before expanding. [Opening the pilot](OPERATIONS.md#closed-pilot) is a separate decision.

## Check pilot progress

Choose **Check pilot progress**. Redeemed invitations count seats. **Settings → Help improve Maya** is a separate, voluntary 35-day study. The first 24 hours start when someone joins the study. Earlier activity is unknown. Withdrawal and account deletion remove their contribution from future snapshots.

| Question                 | What to read                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Did they get started?    | Compare already paired with newly paired. New pairing uses only people unpaired at entry. Look for a brief opened, project created and footage marked filmed.                                                      |
| Did they make something? | Compare reported posts, matching verified links and the optional pride answers, including missing responses. **Multiple posting days** counts creators who report posts on two or more distinct days.              |
| Did they return?         | Of those who worked in days 1–7, how many worked again in days 22–28? A project change, shared draft or reported post qualifies. Receiving an edit guide alone counts only toward the broader repeat work measure. |
| Did opportunities help?  | Expand **Activity**. Compare requested searches, matches, opens, saves, passes, drafts and self-reported outcomes. A mail handoff cannot establish that someone sent a pitch.                                      |

Volunteers at 7–27 days contribute their first seven days. Those at 28–34 days contribute their first 28. These are different people. Each window requires ten volunteers. Counts and differences that expose groups of one to four are withheld. A dash means hidden. At five testers use voluntary interviews. Avoid subtracting snapshots or joining results to costs or website counts.

## Check cost and reuse

Closed staging has a $15 daily threshold for recorded costs. The panel warns at $12, or $84 of the seven-day $105 threshold. These are indicators on the report. They do not cap spending or send alerts. Fixed fees and unknown costs still need a separate reconciliation. The December 18 staging check used an explicitly authorized, verified Clerk account. An ordinary login could not see reports before the grant. After the grant, the same login could read seven-day costs and the masked pilot report. Signed-out reads still returned no records. The website counters stayed off.

Choose **Last 7 complete days** for the previous seven full UTC days.

- Under **Metered costs**, check reported and estimated USD separately. When prices are missing or reads are partial, the total is a lower bound. Reconcile the recorded costs against supplier statements. For the [membership estimate](MEMBERSHIP.md), use model usage, Zernio billable accounts, ScrapeCreators credits consumed and one monthly Linq total. Use a verified quote in place of phone allowances and never add a supplier total to its own itemized charges. Vendor and account group views overlap. Both disappear if any vendor serves only one to four identified accounts within a group.
- Expand **Cost by task** to see which work drives the total. Compare writing replies and checking them with the cost of viewing drafts or shared public clips. The report uses fixed task labels. Inputs include cached tokens. Seconds include repeat attempts with a duration, so they cannot establish the number of videos watched. Entries may cover several calls per text. The task table disappears on partial reads and whenever an identified service, group, task and duration combination has fewer than five accounts. This is another view of the same costs.
- **Scheduled watchlists and topics** combines existing [public discovery counters](../../convex/scout/discovery.ts). In a synthetic example, 6 of 17 successful reads came from cache, leaving 11 fresh reads. If those 17 reads served 32 subscription lookups, grouping avoided 15 reads and caching avoided 6 more compared with one fresh read per subscription. One person can have multiple subscriptions.

The [weekly cache check](../../convex/ops.ts) stops after four indexed pages of up to 500 records each. Incomplete scans, mixed ledger environments, active scrape fixtures and sparse totals yield no cache figure. It requires ten successes and hides nonzero hit, fresh or extra subscription counts below five. Account-specific requests, drills and failed reads contribute no hits. Keep test and live deployments separate. Historical discovery counters lack an environment label.

**Gaps.** These numbers cannot establish first useful reply, same-project conversion, retention after withdrawal, verified outreach or causal lift. Reuse excludes direct links and video analysis. A successful page read can still fail downstream. Retries and supplier pricing prevent converting avoided reads directly into savings.

## Local verification

Run the following from the repository root with synthetic records and mocked providers.

```sh
node_modules/.bin/vitest run --maxWorkers=1 --minWorkers=1 app/ops convex/__tests__/ops.test.ts convex/__tests__/opsPhone.test.ts convex/account/__tests__/usage.test.ts tests/beta/journeys/study.test.ts tests/beta/economics/routes.test.ts convex/scout/__tests__/discovery.test.ts convex/scout/__tests__/watchRecovery.test.ts
```
