# S7 / S8 · Share and widget privacy

## What a creator experiences

1. Sign in on the current build, finish setup and pair Messages. Open a TikTok post, select Share and choose Maya. The sheet shows the post without its tracking query. The sheet has no composer. Follow-up questions go in Messages.
2. Tapping Send submits only the link. Closing the sheet before sending submits nothing. Older clients may still include a note. A repeat within ten minutes opens no second turn. Quiet hours delay a new reply. An uncertain network result suggests checking Messages before retrying.
3. Phone STOP blocks a share until the creator resumes in Messages. Pausing unsolicited outreach in the app still permits a share the creator requests. An unpaired account gets a pairing hint.
4. A sign-out, switch, expired grant or revoked credential can require reopening Maya. An old sheet cannot pick up the new account. A submission already accepted by the server remains a message on the submitting account.
5. Small and Lock Screen widgets open Ideas or Today. Only medium and large Home Screen sizes fetch personal information. A failed refresh displays a neutral state. The gallery uses drawn samples.

## Storage after sharing

For new shares, the inbound message holds the normalized link. The activity record stores its message ID and a short description. Repeat checks use the same creator’s recent inbound messages within ten minutes, bounded by the 25-share daily limit. Older activity records with URLs still deduplicate during that window. The change does not rewrite earlier records. Conversation cleanup and account deletion remain separate. See the [server checks](../../convex/__tests__/sharePrivacy.test.ts).

## Trust boundaries

| Boundary | Behavior |
| --- | --- |
| Clerk and Convex | A login ticket binds to the active Clerk user and session. The app checks it after token retrieval and client login, resets the router and recreates the account view on switches. A failed network sign-out blocks cached reactivation of that session on this device while Clerk sign-out retries. Calendar and Nearby refreshes are separately guarded. |
| Mint | The signed-in creator comes from the authenticated server context. The current app supplies a digest of the expected subject and checks the returned digest. A delayed callback loses its ticket across sign-out, including A → B → A. One pending mint is allowed per current session. Repeated activations reuse a valid grant until its last 12 hours. |
| Lifetime | A creator has one active share grant. Another successful mint replaces it. The server stores a versioned SHA-256 digest and issuance time. The lifetime is 72 hours. Multiple phones can therefore require reopening Maya on the phone that should share. No schema change is required. |
| iPhone storage | The main app stores one random activation identifier in the App Group. Its corresponding item in the shared keychain contains the grant, deployment, expiry and identity digests. The item is device-only, accessible while unlocked and never synchronized. Keychain failure leaves sharing disconnected. There is no plaintext fallback. |
| Retiring a grant | Logout clears the marker and keychain item synchronously and asks WidgetKit to reload. A best-effort POST to the existing share endpoint uses the old bearer to revoke that exact grant. Old 401s can remove only the corresponding keychain item. A delayed revoke cannot remove a replacement. |
| Server | HTTP authorization is checked in the same Convex transaction as the write or widget read. Deleted, deleting, canceled, future, expired and rotated grants are denied. Accepting account deletion erases the grant immediately. Revoke is idempotent. The body never supplies an owner to the HTTP action. |
| Transport | Only build-configured HTTPS Convex origins are accepted. The bearer travels in the authorization header. Extension sessions are ephemeral, disable redirects and persist no responses, cookies or credentials. Both endpoints set private no-store headers. Cover downloads accept only HTTPS storage paths on the same deployment. |
| Widgets | The provider checks the current grant after network and image work and again before rendering. Timeline data omits signed URLs, bearer and identity digests. A dated neutral entry follows the current entry at the earlier of grant expiry or 35 minutes. The requested refresh interval is 30 minutes. The previous 24-hour content cache is removed. |

The project already declares the same App Group on the app and both extensions. Apple documents its use as a [keychain access group](https://developer.apple.com/documentation/security/sharing-access-to-keychain-items-among-a-collection-of-apps) and the [unlocked, device-only keychain class](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlockedthisdeviceonly). Small widgets can appear [in StandBy on the Lock Screen](https://developer.apple.com/documentation/widgetkit/adding-standby-and-carplay-support-to-your-widget). Personal sizes additionally use [WidgetKit privacy redaction](https://developer.apple.com/documentation/widgetkit/creating-a-widget-extension).

### Limits

- An offline logout removes local access immediately. An already copied server bearer could remain valid until the first successful revoke, rotation, deletion or expiry. Maya does not keep a local bearer retry queue. A remote Clerk change becomes known to the app when its SDK observes that change.
- WidgetKit controls refresh timing and existing rendered snapshots. Requesting a reload and providing a neutral timeline entry cannot guarantee instant replacement of all system-owned pixels. Test this explicitly on a signed phone.
- These tests cover synthetic callers, server behavior, native state and rendering. They do not establish a live signed keychain entitlement, a real TikTok host process, the actual carrier route or iOS lock behavior.

## Rollout and recovery

Deploy server and current iOS build together. The versioned digest invalidates the previous unbound defaults-based bearer. The app and extensions remove the old defaults credential and widget payload keys. Ask an upgraded tester to open the new Maya build while online and unlocked before the first share. A stale sheet needs to be closed and opened again. Never request a token, full URL, screenshot of a private timeline or note in a support ticket.

If an account mismatch, personal Lock Screen content or post-STOP message is seen, pause distribution and retain only the build number, system version, size, action sequence and pass/fail outcome. Verify the deployed server and bundle environments, App Group membership and signed entitlements on all three targets.

## Repeatable local checks

Run from the repository root.

```sh
node_modules/.bin/vitest run convex/__tests__/share.test.ts convex/__tests__/sharePrivacy.test.ts convex/account/__tests__/portability.test.ts convex/config/__tests__/tiktokOnly.test.ts
node_modules/.bin/tsc -p convex/tsconfig.json --noEmit
node_modules/.bin/eslint convex/share.ts convex/__tests__/sharePrivacy.test.ts --max-warnings 0
```

Regenerate the Xcode project with XcodeGen in `apps/ios`. Run `MayaTests/SharePrivacyTests`, `MayaTests/ShareLinkTests`, `MayaTests/RouterTests` and `MayaTests/WidgetRenderTests` in the normal simulator suite. The privacy tests use isolated defaults, an in-memory keychain and injected HTTP responses. Coverage includes 50 repeated activations, a late mint, switch before and during send, wrong deployment, disabled keychain, revoked credentials, late cover work, no offline fallback and timeline expiry. The backend tests include 32 simultaneous copies of one share yielding exactly one message, action and job, plus full synthetic deletion.

### Controlled practice sheet

On a disposable Debug install launch Maya with `-MayaFixtures -MayaShareFixture`. This clears that install's local sharing grant. Within five minutes use a host share sheet with a text fixture such as `https://www.tiktok.com/@test/video/123`. Do not navigate to the example. Verify that Maya shows Practice and the link only, then tap Practice. Expect the local completion state and no request or text. A second attempt must require reconnecting. A normal launch ends practice mode. Release builds exclude the fixture switch.

### Signed-device gate before pilot

Use a controlled staging account pair and a test phone approved for delivery. Keep creator accounts and production endpoints out of this rehearsal.

- Verify all three provisioned targets can access the same unlocked-device keychain item. Lock the phone, try each Lock Screen family and StandBy, then unlock. Only generic shortcuts may appear in those contexts.
- Add both personal Home Screen sizes. Verify a fresh idea and cover, no signed URLs in recorded diagnostics, and a working deep link into the correct account.
- Open an A share sheet, change to B and attempt to send from the old sheet. Repeat with an in-flight request, with no network, after logout, after deletion, and after a second device rotates the grant. Confirm B never receives A's message or content. Observe system timeline replacement and record latency without content.
- Verify a paired send from the real host, duplicate, quiet-hours hold, STOP refusal, explicit resume and recovery after expiry. Confirm one accepted share produces at most one turn. Verify a failed sign-out cannot reopen the cached session on restart.
