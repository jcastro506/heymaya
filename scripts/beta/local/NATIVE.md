# Rehearse native signup with a simulated phone

This is a dedicated, disposable local Convex database for one synthetic adult test actor. The iOS app signs in with the normal Clerk development SDK, verifies the regular Convex audience, redeems one invitation and creates a first shoot. The signed event, account transition, scheduler and delivery run through the app backend. A local phone fixture stands in for the Messages recipient and carrier.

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

2. Build a separate Debug app with the matching development publishable key. Override `MAYA_CONVEX_URL` at build time with `http://127.0.0.1:3290`. Verify the effective app endpoint before opening the app. Skip all fixture and preview launch arguments. Confirm a clean test login through Continue. Set the first name to **River**, confirm adult eligibility, enter the invitation and choose **Plan my first video**. Give a fictional subject, such as a blue mug. Leave social, Google and device permissions disconnected.

3. Tap **Text Maya**. Cancel the system composer if it opens. A simulator can report that Messages is unavailable. The app has already requested a one-time pairing link. Confirm the status flags through `linkReady`, then pair within 15 minutes. Tap **Text Maya** again to renew an expired link.

   ~~~sh
   node scripts/beta/local/check-native.mjs "$DIR" status
   node scripts/beta/local/check-native.mjs "$DIR" pair
   ~~~

   Pair tests an invalid signature, uses the actual one-time code in memory, submits one signed event twice and checks for one receipt and two greeting bubbles including the starter tip. The command waits up to 90 seconds for delivery. Check that the running app opens Today, that the starter remains there after a relaunch, and that the simulated link has been consumed.

4. Exercise the withdrawal path separately. No other text can be supplied to this command.

   ~~~sh
   node scripts/beta/local/check-native.mjs "$DIR" stop
   ~~~

   Verify `stopped` and `refusedAfterStop`. The first requires a recorded STOP and one courtesy reply. The second checks that the next proactive write was blocked.

5. Sign out of the test session, stop this backend with Control-C and dispose of the private directory and simulator after recording the boolean results. No live Clerk account is deleted by this script. Start from a new stack for a second signup. A setup or guard error is a reason to check the isolated project and environment, never to point the helper at a shared deployment.

## Boundaries and offline regression

The native copy sets no recurring crons, publishes only the signed inbound and fake Linq HTTP routes and omits all ordinary local helper templates. The CLI checks the private directory, anonymous selection, ports and per-run marker. The application transport allows only direct POSTs to the local phone fixture, one simulated sender and the fictional service line. Secrets for signing the local webhook are generated per run and passed privately over stdin. No vendor keys are imported. The CLI may need to acquire its local runtime. Real development authentication still contacts Clerk and requires its verification keys. The operating system and dependency downloads remain outside the scope of these application controls.

~~~sh
./node_modules/.bin/vitest run tests/beta/native.test.ts
~~~

The offline test builds the restricted project and runs the handlers in memory with a synthetic identity and intercepted HTTP calls. It never starts a server. The offline run cannot prove the public issuer configuration, a real Clerk login, the system Messages handoff, physical-device signing or carrier delivery.
