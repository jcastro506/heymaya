# Beta delivery record

Read [the plan](PLAN.md) first. This log distinguishes source changes from deployment and evidence. All times are UTC on 16 December 2026 unless otherwise noted. No distribution or invitations implied.

## 0 · Setup and baseline

- Started from 88f15fc8, with three pre-existing edited files in calendar/firstIdeas, its test and eval/backtest. Retained them in the checkout. Beta work is on codex/maya-creator-beta.
- Local baseline 212 Vitest files passed, 1,702 tests passed and two skipped. Maya built on Xcode 27.3, iOS 26.5. XCTest 54 executed, five skipped for calendar permission, zero failures.
- Guards had picked up unrelated nested worktrees. ESLint also picked up generated Vercel bundles and a worker's compiled JavaScript. Scoped traversal to exclude these generated inputs. Guards passed, ESLint then reported zero errors and 53 warnings.
- Next initially stalled in sandbox, then failed on the Google font loader for Bricolage Grotesque. Bundle the same four variable families through package-lock. Regenerated Next types after moving aside a stale development validator that referenced a removed route.
- Baseline development model evaluation started on 20 available TikTok scenarios, run expert-1797394764277. Remaining cases depend on missing legacy persona eval-quality-both-mealprep-large. No external recipients.
- Retry with permissions on a dedicated simulator passed all 54 XCTest cases including EventKit. Next production build compiled and generated all 25 pages with packaged fonts.

## 1 · Invitation and first shoot

- The operator can open or pause a 50-seat cohort. Invites are single-use, cryptographically random, stored only as a digest and capped per account for invalid attempts. Used slots stay spent after deletion. Adult confirmation, access, retry and checkout checks are server-side. No invitations issued outside tests. Legacy deployments stay on existing plans until configured.
- Added native invitation entry, optional first-shoot route, three-shot plans from the creator’s subject, hands/voice/face preferences, server resume, first tip by phone, app retry and connect-later controls. A creator can connect TikTok instead. No read job for an unconnected starter. Beta members skip unrelated permission requests.
- 213 Vitest files passed, 1,706 tests passed, two skipped. TypeScript passed. Xcode test run succeeded on the isolated iPhone 17 Pro, including new beginner routing. Real-world device and service proofs still outstanding.
