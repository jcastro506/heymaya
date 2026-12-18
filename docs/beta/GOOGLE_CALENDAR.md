# Google Calendar connection checks

This change needs a coordinated website, Convex and iPhone rollout. A previous uncompleted sign-in needs to start again in the updated app. A working grant keeps its existing connection. A previous grant with no verifiable primary calendar requires explicit disconnect before linking another account.

## Consent and recovery

- The signed-in initiator gets a fresh, one-use request. The server stores a digest of the state and a PKCE challenge. A newer attempt cancels outstanding Calendar requests for that creator.
- The authenticated browser retains its verifier in a short-lived HTTP-only cookie. The phone holds its own verifier in memory during an ephemeral system sheet. A public phone callback can stage an encrypted authorization code for at most two minutes. Only the matching signed-in initiator can finish the exchange.
- The two fixed destinations return to the current website handoff, including denials. Provider exceptions, arbitrary redirect targets, account identifiers and credentials stay out of completion URLs. The phone requires the exact completion callback and the original active session.
- The consent page requests Calendar read and event write access. Fresh grants need both scopes, an identified primary calendar and a refresh token. A new consent never borrows a previous refresh token. The pilot does not request Gmail access. [Google documents the effects of incremental grants and combined revocation](https://developers.google.com/identity/protocols/oauth2/web-server).
- Temporary service and quota failures keep credentials for the next scheduled retry. A confirmed permission failure or dead refresh token closes access and clears imported Google events and related signals. Settings allows reconnect or disconnect. Previously authorized iPhone busy intervals are independent.
- Disconnect clears pending requests and local access before bounded remote cleanup. Missed cleanup can leave Google copies when a token has already expired or Google is unavailable. A successful provider write already in flight cannot always be recalled. A late create that loses its local grant triggers a best-effort removal of the exact event it created.
- A grant generation travels through reads, imports, model classification, signals, notifications and event writes. Late token responses additionally have to match the credential being refreshed. Retired callbacks cannot re-enable a grant.

## Release checks

Use only synthetic credentials in automated tests. The provider boundary is intercepted. These tests do not establish the registered redirect URI, provider review status, live Google authorization, signed-device handoff or real calendar changes.

```sh
node_modules/.bin/vitest run convex/calendar/__tests__ tests/beta/googleCalendarRoutes.test.ts convex/account/__tests__/deletion.test.ts convex/account/__tests__/portability.test.ts convex/partnerships/__tests__/workflow.test.ts convex/partnerships/__tests__/pilotDeals.test.ts
```

Run `MayaTests/GoogleCalendarPrivacyTests` with the normal simulator suite. Before distribution, verify that the intended Convex deployment, Google client and exact HTTPS callback origin match. On a controlled staging phone and empty calendar, exercise denial, app cancellation, wrong account, a successful primary calendar connection, one explicit booking, revocation, recovery and disconnect. Verify no duplicate events after an iPhone-calendar fallback. A test report needs outcomes and timestamps only. Keep credentials, full URLs, event titles and email addresses out of logs and screenshots.
