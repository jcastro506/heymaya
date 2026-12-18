# Staging compatibility check

Use this before merging a candidate into `staging` and again on the merged revision. A merge triggers the Vercel preview on staging.hey-maya.ai. Convex and iOS have separate release histories. Keep the existing site, admissions, messages and service settings unchanged during inspection.

## 1. Check a reviewed checkout offline

From the repository root with the pinned dependencies installed, run the following. The first command exercises the real local registrations and a simulated CLI response. The second prints the current local branch and pins. It intentionally reports missing pins.

```sh
node --test scripts/beta/release/*.test.mjs
node scripts/beta/release/preflight.mjs
```

Independently verify the PR head and current staging branch in GitHub. Assign the full reviewed commit IDs to `CANDIDATE` and `BASE`. After merge both should equal the reviewed staging tip. The checker does no fetch and can only compare against existing remote-tracking refs.

```sh
node scripts/beta/release/preflight.mjs --candidate "$CANDIDATE" --base "$BASE"
```

- The branch must be `codex/maya-creator-beta` or `staging`, clean, synchronized with its local origin ref and contain the staging base. A mismatch blocks the check. Resolve drift through review.
- The tracked XcodeGen project must select Release configuration, pass its Convex URL to Maya, Share and Widget, and keep Debug separate. Check the actual archive again. Local overrides, Clerk registration, installed apps and live domain associations are outside this source check.
- The checker reads the [28 selected contracts](../../scripts/beta/release/contracts.mjs) from an in-memory build of the checkout. It evaluates module registration in a context without provider configuration and calls validator exporters only. Use trusted source. It starts no backend, executes no handler and generates no app files.

## 2. Compare approved metadata when authorized

This optional step contacts Convex using an existing CLI login. It requires the reviewed local CLI 1.45.0. Use a direct pipe on macOS or Linux. Never substitute a deploy, function invocation, data export or environment dump for this check.

```sh
set -o pipefail
node scripts/beta/release/read-staging.mjs --metadata-only |
  node scripts/beta/release/preflight.mjs --candidate "$CANDIDATE" --base "$BASE" --compare
```

[The reader](../../scripts/beta/release/read-staging.mjs) runs `function-spec` only for `precise-canary-781` with an empty env file. The CLI reads the API specification and cloud URL through system queries. It returns all function metadata to the reader in memory. The reader checks the exact HTTPS host, drops unapproved functions, suppresses child diagnostics and emits selected names, access, kinds and SHA-256 validator digests. It never asks for customer rows, opens an invitation, changes availability or sends a message. The local test substitutes a fake CLI. No live result is implied.

| Result | Interpretation                                                                                                                                                                                                         |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exit 0 | Requested checks passed. Without `--compare`, `differences` is null and staging has not been read.                                                                                                                     |
| Exit 1 | A pin, checkout, source check, supplied recovery anchor or signature failed. Review missing paths and changes in access, arguments or results. A new function can require a backward-compatible backend rollout first. |
| Exit 2 | The checker could not read a usable local build or current metadata. Check authentication separately. Avoid logging credentials or raw CLI output.                                                                     |

A direct comparison accepts a snapshot up to 15 minutes old. The stream is unsigned. Discard it after use. Object key ordering is ignored. Union ordering and optional fields are compared conservatively. `withoutReturnValidator` lists replies whose shape requires native decoding tests. Even identical signatures cannot establish schema compatibility, index readiness, HTTP routes, behavior, the deployed commit, consent state or STOP enforcement. `releaseApproved` always remains false.

## 3. Prove recovery separately

Obtain `WEB_BASE` from the last working Vercel deployment behind the staging alias and `BACKEND_BASE` from the independent release record for the named Convex staging deployment. Both must be full source commit IDs. Preserve the actual deployment references privately. Do not assume either equals the current branch.

```sh
node scripts/beta/release/preflight.mjs --candidate "$CANDIDATE" --base "$BASE" \
  --web-base "$WEB_BASE" --backend-base "$BACKEND_BASE"
```

This only checks that corresponding source files exist locally. Missing anchors stay false. Verify the alias recovery destination, test an older client against the new backend and rehearse backend recovery with synthetic data, including pending work and schema changes. Preserve existing sessions, requested replies, STOP and deletion. A code rollback cannot undo delivered messages or restore removed fields.

Compare both directions before changing the backend. Use the last deployed source as the base when it differs from the staging branch.

```sh
node scripts/beta/release/schema.mjs --base "$BACKEND_BASE" --candidate "$CANDIDATE"
```

A clean forward comparison can still leave a rollback incompatible. If the reverse direction would reject new fields, remove indexes or drop tables, restore the earlier behavior in a new reviewed revision that preserves the expanded schema. Review scheduled jobs and existing writes separately. This comparison uses Git source and never reads customer records.

## 4. Rehearse the exact backend source

Use a reviewed checkout with the locked dependencies installed and the normal local tracking ref for `origin/staging`. Set `CANDIDATE` to the full, **merged staging tip**. A PR head by itself cannot authorize a backend write. The [two](../../scripts/convex-deploy.sh) [aliases](../../scripts/convex-staging.sh) share a single named staging path. Run one alias and the separate recovery rehearsal.

```sh
npm run convex:staging -- --candidate "$CANDIDATE"
bash scripts/rollback.sh "$BACKEND_BASE" staging --candidate "$CANDIDATE"
```

These commands are offline by default. They use local Git objects, a private temporary folder and the installed TypeScript compiler. The recovery pin must be a distinct ancestor in staging history. The caller's checkout can remain on the development branch. A shallow history, dependency mismatch, missing pin, fake model setting or unknown flag stops the operation. The old project-key alias `npm run deploy:staging` accepts exactly the same arguments. Never pass extra Convex CLI options.

- Save the commit and `backendSha256` from each plan. The digest covers each selected path, byte length and exact content in Git tree order, including the minimal dependency manifest synthesized from the lockfile. It excludes the compiler output, installed modules and deployment environment. Identical source does not prove that the hosted deployment matches.
- Review the counts for test files and other excluded backend files. Only tracked Convex code, its TypeScript config, two JSON imports, three shared web helpers when present and the synthetic manifest enter the temporary source. Local modifications, npm scripts, credentials and Git metadata stay out. The operator's installed dependencies are linked. Cleanup runs on success or failure without switching branches or copying local secrets.
- Compare the recovery plan's schema and cron file flags against the staging tip. They are source hints. Independently check the deployed schema, pending jobs and any existing writes. **If newer fields have been written or newer jobs scheduled, an older backend may fail validation or strand work.** Keep the expanded schema, indexes, handlers and argument shapes as needed. Prefer a reviewed compatibility release that restores earlier behavior while accepting both versions. Use that path too if the intended prior backend is outside staging history. Never remove fields, downgrade stored records, delete jobs or clear tables to make a rollback fit.

## 5. Separate staging writes from inspection

The only write option is an explicit `--apply precise-canary-781` appended to **one** of the commands above after operator review. Publishing and recovery are separate decisions. Do not apply both as a sequence. The runner checks the exact endpoint with the existing CLI login and checks the current remote staging tip with a read-only Git request. It then invokes one `dev --once` against the named developer deployment in the temporary directory. The selector contains only the staging name. The child receives no deploy key, custom URL, fake providers or model overrides from the shell. Log tailing and code generation are disabled.

The CLI can update hosted functions, indexes, schema and cron registrations. A successful exit still requires a fresh metadata comparison, review of the deployment history and a controlled smoke test. A transport failure or timeout can leave acceptance unknown. Check history before any retry. No command here restores database contents, admits testers, sends a test message or rolls back Vercel. Recover the staging web alias independently to the verified deployment if needed. These protections cover the staging wrappers only. Direct CLI commands bypass them.

## 6. Keep people out of the rehearsal

- Verify [enrollment](../../convex/onboarding/access.ts) independently. With `ENVIRONMENT_NAME=staging` and no enrollment row, new admissions default to `closed`. This avoids both paid signup and automatic free access on first deployment. An explicit `off` selects legacy paid signup even on staging. Missing rows in every other environment retain the paid signup default. Only `open` allows new invitation redemptions. Existing trial, active and complimentary accounts remain separate. Check this behavior again before restoring older code.
- The checker never reads or changes live enrollment. A staging name, test payments or disabled partnership email gives no guarantee of phone isolation.
- Use the [isolated native phone rehearsal](../../scripts/beta/local/NATIVE.md) for pairing, replay and STOP. Before any shared smoke test, independently verify a dedicated synthetic identity and line, recipient restrictions, queued delivery behavior and provider separation. Never change existing users' contact settings to test.
- Confirm the intended Clerk issuer and Convex audience, callback URLs, associated domains and the [physical device and distribution checks](IOS_RELEASE.md). Follow the [pilot gates](PLAN.md#release-gates-and-pilot-protocol) before inviting anyone.
