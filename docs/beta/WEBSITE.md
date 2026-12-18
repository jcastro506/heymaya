# Creator beta website

## What a creator can do

- See “Your TikTok assistant.” and a specific first-post exchange. The creator has ten minutes, ice, coffee, milk and a preference to stay off camera.
- Play, pause or scrub an eight-second silent illustration. The creator records ice first and milk second. The edit uses a glimpse of the pour, the clink of ice and the same pour held to its finish. Maya gives notes. The creator edits and posts.
- Open the shot list alongside the illustrated example. The creator films two clips in order. The three cuts tell the story. Details about preferences, control, sharing and results are in the FAQ.
- Explore a fictional match for a cold brew roaster. The example separates a public contact from an actual commission. Pitch text is editable on the page without a form, persistence, analytics or send action. In the pilot, matches require opt-in and current source checks. A creator opens a draft in their own mail app and chooses whether to send.
- Read invitation requirements, support, privacy and terms without signing in, sharing information, following an external link or enabling cookies. The beta takes no card. Existing paid subscriptions and the original billing-return path are separate.

## Reading effort and interaction checks

December 18. The invitation path goes from a sign-in and an adult confirmation to a draft that the creator sends in Messages. A first video, a name, TikTok and calendar access are optional. Support answers open on demand. A link from inside the site to a specific answer uses normal fragment navigation so the browser opens the matching disclosure. The private link guide never reads an account or a post.

The local production build at 390 by 844 CSS pixels, regular text, reduced motion, no optional counters, private installation and no configured support email produced the following measurements. Baseline used the earlier design at 5cf7df9a and the same fonts, browser and settings. Visible words count only rendered main content with disclosures closed. The height includes the header and footer. The browser check uses inclusive word limits as a regression alert, not a writing goal.

| Page | Earlier words | Now | Earlier height | Now |
| --- | ---: | ---: | ---: | ---: |
| Home | 615 | 255 | 5,726 | 3,702 |
| Joining | 237 | 119 | 1,798 | 1,114 |
| Support | 520 | 94 | 3,304 | 1,371 |
| Ideas link | 49 | 32 | 844 | 844 |

Chromium and WebKit each exercised 35 layouts, keyboard controls, plain HTML, direct help fragments, emergency pause and private link cases in local builds. The script limits internet access to loopback. A beta installation test uses a synthetic Apple link and blocks navigation before the browser could reach the store. It does not establish a live installation or a conversion rate.

## Release settings

The website is static at build time. Rebuild the appropriate site after changing installation, support, indexing or measurement settings. The backend controls real enrollment. A site deployment or Apple link never grants access.

| Setting | Result |
| --- | --- |
| Neither public Apple URL configured | The staging branch defaults to paused. Other branches explain private installation. No redirect, checkout or QR. |
| `MAYA_BETA_INSTALL_STATE=private` | Allows private installation instructions on staging without a public link. This does not admit anyone on the backend. |
| `NEXT_PUBLIC_TESTFLIGHT_URL` | A public group link on `testflight.apple.com/join/` opens only after a deliberate action. Never configure personal links or a private invitation code here. |
| `NEXT_PUBLIC_APP_STORE_URL` | A listing on `apps.apple.com` takes precedence. An optional `NEXT_PUBLIC_APP_STORE_ID` must agree with the listing. A valid TestFlight group is the fallback. |
| `MAYA_BETA_INSTALL_STATE=paused` | Displays the pause and removes installation links, QR and new-account steps. Pause admissions on the backend as well. |
| `MAYA_SUPPORT_EMAIL` | Use a monitored public support address. If absent or malformed, the page directs invited creators to reply privately to their invitation sender. Before public distribution, verify that contact route, the responsible organization and final legal and privacy wording. |

The website strips query strings and fragments from configured Apple links and ignores incoming destinations. The QR encodes the same validated public URL as the button. There is no website code-entry page, campaign cookie, automatic redirect to a store, waitlist or smart banner.

Production search includes only the home page, support, privacy and terms. Other environments decline indexing. Existing session, token and operational checks remain in place. See [Operations](OPERATIONS.md) for branch boundaries.

## Links from Messages

A creator who lands in Safari may already have Maya. The web shows the exact path to try in the iPhone app with a second route to [support](../../app/support/page.tsx). The invitation page is only an option for anyone who still needs the app.

| Link | Purpose | When opened on the web |
| --- | --- | --- |
| `/app/today`, `/app/plan`, `/app/results` | Current shoot, upcoming sessions or post numbers | Look on Today. The guide distinguishes filming times from subscription plans. |
| `/app/ideas`, `/app/deals` | Ideas and opportunities | Open Ideas or Deals. No pitch is sent. |
| `/app/calendar` | Optional calendar setup | Open You, tap the gear, then use Your calendar. No browser permission request. |
| `/app/lane`, `/app/you`, `/app/settings`, `/app/billing` | Watchlist, preferences, accounts or subscription | Find the relevant controls on You. |
| `/o/idea/<id>`, `/o/post/<id>` | Private video idea or post | Drop the ID before rendering. Sign in to Maya on the original phone, retry the text, or look under Ideas or Today. The app verifies ownership. |
| `/o/billing` | Browser return from TikTok, Google Calendar or Stripe | Check the signed-in account. Only the fixed, expected sheet callbacks can request an automatic return. No success or charge claims come from the query. |
| `/start`, `/sign-up`, legacy `/app/settings` returns | Old onboarding links | Retired signup and start links go to invitation instructions. A recognized TikTok or checkout return goes to a neutral status guide. |
| `/g/<token>`, `/g/callback`, `/g/done` | Existing Gmail integrations | Browser flow with a neutral result page. The creator beta uses email drafts without a mailbox connection. |
| `/go/<code>`, `/k/<slug>`, `/m/<code>` | TikTok references, published media kits, expiring pitch drafts | Keep each web handler and its existing link checks. |
| `/api/google-calendar/*`, `/api/account/*`, `/sign-in` | Consent, account tools, web session | Keep the existing authenticated or callback-specific checks. |

[The route list](../../lib/appHandoff.ts) supplies the well-known Apple association response. Set `APPLE_TEAM_ID` to the ten-character signing team identifier on staging and production. A missing or malformed value gives a non-cacheable 404. Confirm the team and bundle match the signed app, and check that both associated hosts serve the JSON without redirects or authentication. Only the ten supported app paths and the two object patterns are claimed. Apple distribution and real device association need separate checks.

The proxy sends a same-origin 303 to an allowlisted path under `/open/` for a missed app link, replacing query strings and inherited fragments. Private pages skip Clerk, optional usage counts and personalized previews. Provider pages keep only fixed callback hints. Hosting services can still see the incoming request path. Keep links out of support transcripts and use synthetic IDs for tests.

## Optional website counts

Off unless configured. Removing the signing key closes the count route. Leave it unset for the simplest pilot. If enabled, set a **different random 32-byte secret encoded as 64 hexadecimal characters** in each environment. Store it as server-only `MAYA_SITE_METRICS_KEY` in both Next and the matching Convex deployment. Never add a public prefix. Neither the website footer nor the browser needs that secret.

| Environment | Vercel environment | `MAYA_SITE_METRICS_ORIGIN` | `NEXT_PUBLIC_CONVEX_URL` | Convex `ENVIRONMENT_NAME` |
| --- | --- | --- | --- | --- |
| Staging | `preview` | `https://staging.hey-maya.ai` | `https://precise-canary-781.convex.cloud` | `staging` |
| Production | `production` | `https://hey-maya.ai` | `https://resilient-mandrill-621.convex.cloud` | `production` |

The environment combinations are deliberately fixed. Recheck the mapping against the intended deployment before enabling. Alternate preview hosts cannot post counts. A separate local mode permits two distinct HTTP addresses on 127.0.0.1 with no Vercel environment.

1. An unchecked footer control enables counts only for the current browser tab. Blocking storage, Do Not Track or Global Privacy Control keeps counts off. Turning it off stops future counts. There is no advertising SDK or session replay.
2. After consent, the browser attempts each fixed event at most once per tab. The four actions are viewing the landing page, trying the sample edit, viewing invitation steps and tapping a validated install link. A network failure never blocks that action.
3. The site endpoint requires the expected host, origin, plain-text allowlisted event and explicit opt-in header. It signs the deployment, event, UTC minute and a random slot. It forwards no browser cookies, URLs, identifiers, referrers, IP headers, messages, clips, contact information or pitch text. Hosting and network providers still process normal request metadata.
4. The backend authenticates the signature and rejects old, future and cross-environment requests. One 8,192-bit replay filter per active minute expires at the two-minute boundary. Weekly counters are scheduled for deletion 35 days after their Monday UTC start. Scheduled removal can lag.
5. The internal query `siteUsage:report` returns only four complete UTC weeks, no filters, no current-week running totals, no visitor journeys and no exact counts under five actions. A missing or small value is unknown. Never combine with account records.

The totals are directional actions. They cannot establish distinct people, installation, activation, signup or causality. Slot collisions undercount, browsers can reopen tabs, some requests fail and self-reported public events can be forged. No identifiers are collected to reconcile those differences. Keep operator decisions about admitted creators separate.

## Reproducing checks

Use a clean isolated checkout, its lockfile, no personal configuration and no live credentials. Generated API types must include `siteUsage`. Do not reuse a checkout running a Next development server.

```sh
npm ci
npm run guards
npx vitest run app/api/site-usage app/landing app/onboarding convex/__tests__/siteUsage.test.ts convex/billing/__tests__/tiers.test.ts lib/__tests__/appLink.test.ts
npm run build
npm run start -- --hostname 127.0.0.1 --port 3433
```

Run the browser checks in a second terminal. Use an existing Playwright installation or install one outside the project. The script restricts page traffic to the loopback origin and starts a blank headless browser profile. Optional screenshots go to the directory passed to `--out`.

```sh
qa="$(mktemp -d)"
npm install --prefix "$qa" --no-save playwright@1.61.1
"$qa/node_modules/.bin/playwright" install chromium
export PLAYWRIGHT_MODULE="$qa/node_modules/playwright"
node scripts/beta/site-browser.mjs --out "$qa/private"
```

For the local synthetic rehearsal only, rebuild and restart with the following values. The signing string is a public fixture, unusable as a real secret. The receiver on 127.0.0.1 port 3444 verifies the signed payload from the production Next handler and returns a simulated success. A separate Convex test exercises real mutation and report logic against an isolated database.

```sh
export MAYA_SITE_METRICS_KEY="$(node -p "'c3'.repeat(32)")"
export MAYA_SITE_METRICS_ORIGIN=http://127.0.0.1:3433
export NEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3444
export NEXT_PUBLIC_TESTFLIGHT_URL='https://testflight.apple.com/join/Ab12cD34?ct=discard'
export MAYA_SUPPORT_EMAIL=help@example.invalid
npm run build
npm run start -- --hostname 127.0.0.1 --port 3433
```

```sh
node scripts/beta/site-browser.mjs --out "$qa/beta" --access beta --stats --receiver
```

For the private link suite, set the synthetic value `APPLE_TEAM_ID=ABC1234567` in the local server process. The browser checks both a normal tab and a script-free visit. Auth sheet callbacks are inspected as raw HTTP without launching other apps.

```sh
node scripts/beta/site-browser.mjs --links --out "$qa/links"
PLAYWRIGHT_BROWSERS_PATH="$qa/engines" "$qa/node_modules/.bin/playwright" install webkit
PLAYWRIGHT_BROWSERS_PATH="$qa/engines" node scripts/beta/site-browser.mjs --links --browser webkit --out "$qa/webkit"
```

Repeat with `NEXT_PUBLIC_APP_STORE_URL=https://apps.apple.com/us/app/maya/id6740000000` and `--access store`. Also test `MAYA_BETA_INSTALL_STATE=paused` and `--access paused`. The browser prevents marketplace navigation, including during the simulated install click. Release checks still need an actual iPhone, an authorized install, an invitation, working support, a staged account and the relevant provider round trips.

### Assets and evidence

The coffee scene, envelope stamp, phone, app illustration and folded m are original hand-authored SVG and CSS. All people and brand examples are fictional. Fonts use the existing local project packages. No third-party images, customer screenshots or endorsements were used.

The [identity source](../../design/brand/README.md) supplies the website, iPhone icons, widget and contact art. Use `node design/brand/render.mjs` to check the generated files. To regenerate the social preview from the latest local site build, run `node scripts/beta/site-browser.mjs --brand --out "$qa/brand"`. Inspect the result before replacing `app/opengraph-image.png`. Update the alt description when changing the subject.

Browser checks cover five public pages across 320, 390, 430, 768, 1024, 1280 and 1440 CSS pixels. The script also checks keyboard navigation and playback, reduced motion, no JavaScript, the editable example, footer controls, billing disclosures, rejection of untrusted redirects and no external requests. These are local browser and synthetic transport checks. They do not verify Apple distribution, deployed database credentials, ad hoc third-party settings, connected creator accounts or phone delivery.
