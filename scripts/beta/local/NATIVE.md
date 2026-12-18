# Rehearse native signup with a simulated phone

Use one disposable local Convex database and one synthetic adult creator. The iOS app signs in with the normal Clerk development SDK, verifies the regular Convex audience and redeems one invitation. After pairing, a signed reply to Maya’s opening creates a three-shot plan. The real worker, project and delivery code run against a simulated phone and carrier.

## Before starting

Use a fresh iPhone simulator, a development Clerk instance and a designated development test login. The development application must allow the iOS bundle and team. The Clerk JWT template named `convex` must supply audience `convex`. Keep the publishable key, the public issuer and the test session on that same development instance. No Clerk secret is needed. Keep user credentials, real messages, creator data and real phone numbers out of this rehearsal. Never send from the system Messages app.

In a terminal in the repository, set `MAYA_QA_CLERK_ISSUER` to the public development issuer in the form `https://instance-name.clerk.accounts.dev`. Leave off the trailing slash. Then run the following command and keep it running until the end.

~~~sh
node scripts/beta/local-backend.mjs native
~~~

The launcher creates a new private temporary directory and uses only ports 3290 and 3291. It rejects extra arguments. If a port is occupied, leave the other service alone. Wait for both to be available. The ordinary scale and watchlist runs can keep using 3210 and 3211.

## Test one signup

1. Wait for the backend to report readiness. Set `DIR` in another shell to the path it printed. Prepare the stack once, before the first signup.

   ~~~sh
   node scripts/beta/local/check-native.mjs "$DIR" prepare
   ~~~

   Only the single-use pilot code is written to `$DIR/.native-invite`, readable by the owner. Supply it directly to the test entry field. Keep it out of arguments, logs, screenshots and shared reports. A second prepare is refused.

2. Build a separate Debug app with the matching development publishable key. Override `MAYA_CONVEX_URL` at build time with `http://127.0.0.1:3290`. Verify the effective endpoint before opening the app. Skip all fixture and preview launch arguments. Sign in through **Continue**. In **Your invitation**, paste the code, confirm **I’m 18 or older**, review the terms and tap **Open Messages**. A new creator should reach the draft without supplying a name or project. Leave TikTok, the watchlist, Google and device permissions alone.

3. Cancel the system composer if it opens. A simulator may report that Messages is unavailable. Check the one-time link state before pairing. Expect `account`, `admitted` and `linkReady` to be true and `named`, `started` and `paired` to be false. Pair within 15 minutes. To renew an expired draft, use **Open Messages** again.

   ~~~sh
   node scripts/beta/local/check-native.mjs "$DIR" status
   node scripts/beta/local/check-native.mjs "$DIR" pair
   ~~~

   Pairing checks rejection of a bad signature and replays a valid signed event. Verify one receipt, the consumed link and one delivered invitation. The report should show `rejectedUnsigned`, `replaySafe`, `paired`, `delivered` and `invited` as true, with `linkReady` and `started` false. Confirm the running app opens **Today**. Leave the optional first-shot form untouched.

4. Reply from the simulated phone. The only allowed subject is “my scratched blue mug”. The command checks a rejected signature and repeats the valid inbound event to verify deduplication. It waits for the conversation worker to finish, the phone to receive one reply and the same creator to have one matching three-shot starter.

   ~~~sh
   node scripts/beta/local/check-native.mjs "$DIR" reply
   ~~~

   Expect `received`, `replied`, `started` and `threeShots` true, with `filmed` false. In **Today**, check for the close-up of the mug’s rim, the tap and the wider reveal. Use **I filmed it** in the app, relaunch and check that the same plan is still marked **Filmed**. Verify the app write before exercising STOP.

   ~~~sh
   node scripts/beta/local/check-native.mjs "$DIR" status
   ~~~

   Require `filmed` to be true. The helper cannot advance a project. It checks the saved stage, filming time and matching app action.

5. Send a signed STOP through the local simulated carrier.

   ~~~sh
   node scripts/beta/local/check-native.mjs "$DIR" stop
   ~~~

   Verify `stopped` and `refusedAfterStop`. The first requires a recorded STOP and one courtesy reply. The second checks that the next proactive write was blocked.

6. From **You**, open **Settings** and sign out. Confirm a relaunch returns to sign-in and shows no previous project. Sign-out is an app check. The helper does not read a Clerk session or delete any Clerk account. Stop this backend with Control-C, retain only the boolean results and dispose of the private directory and simulator. A new signup needs a new stack.

Each delivery check waits up to 90 seconds. After an interruption, use `status` to inspect progress without resending anything. Never point this helper at a shared deployment or pass phone numbers, messages, credentials or extra arguments.

### Earlier pre-pair projects

For a separate compatibility run, a test actor with a pre-pair starter keeps the same project. The only accepted explicitly confirmed test name is **River**. Pairing should deliver one combined greeting and first shot with `started`, `threeShots` and `delivered` true, `invited` false. Skip `reply` and check `stop` directly on this route.

## Boundaries and offline regression

The native copy sets no recurring crons, publishes only the signed inbound and fake Linq HTTP routes and omits all ordinary local helper templates. The CLI checks the private directory, anonymous selection, ports and per-run marker. The application transport allows only direct POSTs to the local phone fixture, one simulated sender and the fictional service line. Secrets for signing the local webhook are generated per run and passed privately over stdin. No vendor keys are imported. The CLI may need to acquire its local runtime. Real development authentication still contacts Clerk and requires its verification keys. The operating system and dependency downloads remain outside the scope of these application controls.

~~~sh
./node_modules/.bin/vitest run tests/beta/native.test.ts --maxWorkers=1 --minWorkers=1
~~~

The offline tests build the restricted project and exercise the signed webhook, scheduler, app mutations and simulated delivery in memory. They also check operator command ordering and output redaction with a stubbed CLI. No server starts. Public issuer configuration, real Clerk login, system Messages handoff, physical-device signing and carrier delivery need separate evidence.
