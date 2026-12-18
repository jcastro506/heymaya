# Testing edit suggestions on a four-clip album

[The first test](../../scripts/draft-studio.mjs) checked whether a model could count appearances in an eight-second stack. [This runner](../../scripts/beta/drafts/run.mjs) checks whether Maya notices movement, distinguishes two takes with the same objects, suggests a cut and remembers the footage when the creator changes the request.

Maya suggests edits in Messages. The creator makes every cut. The app stores private suggestions under **Ideas → Edit notes**. Maya cannot change, export or post the video.

## Reproduce locally

Use Node 22, installed project dependencies including Next’s optional `sharp` with SVG support, `ffmpeg` with libx264 and `ffprobe`. Run from the repository root. One Vitest worker, one renderer thread and one encoder thread are enough.

```sh
node scripts/beta/drafts/run.mjs --clips
node scripts/beta/drafts/run.mjs
node_modules/.bin/vitest run --maxWorkers=1 --minWorkers=1 tests/beta/drafts/drafts.test.ts
```

The first command generates the three playable clips and verifies their decoded frames. The second builds fresh clips and rehearses both turns offline. The last runs adversarial checks for the grader and network boundary without encoding video. Each CLI run prints a new temporary directory. Compare `manifest.json` for SHA-256 digests, tool versions and per-frame pixel counts. Expect the same shot timing across machines. Encoded bytes may vary with encoder or renderer versions.

Each movie is a silent 360 × 640 H.264 MP4 with 96 frames, 12 frames per second, and no people, titles, imported media or audio. `frames.png` shows clips 1, 3 and 4 in rows at the sample times in the manifest. Inspect the actual movies for movement between frames.

| Position | What a person can verify in the file |
| --- | --- |
| 1 | An empty arch for 2.5 seconds. A red marble rolls left to right across its front from about 2.5 to 4.5 seconds. It returns right to left behind the two pillars from 5 to 7.5 seconds. |
| 2 | A synthetic download returns HTTP 503. No movie, model watch or visual evidence exists for this slot. |
| 3 | The panels wait, then slide apart from 4.25 to 5.25 seconds. The yellow star rises and sparkles appear. |
| 4 | The same frames in reverse. The star sinks. The panels cover it from about 2.67 to 3.67 seconds and stay shut. |

[The renderer](../../scripts/beta/drafts/fixtures.mjs) verifies dimensions, length and absence of audio, then decodes the actual MP4s. It measures red-pixel motion and occlusion, the start of visible gold and similarity of the reversed gold-pixel sequence. This catches a bad fixture before the watcher sees it. The model receives no frame sheet, answer key or filenames.

## What runs

A signed synthetic iMessage webhook arrives twice. The runner drives the production batch fetch workers in order 4, 2, 3, 1 against an in-memory attachment host. It checks that the burst waits until the last pending file completes. It then calls the production conversation and editing functions, retries that turn and sends the next text through the inbound mutation 71 simulated seconds later. A creator-scoped app query reads the stored guides.

1. “help me cut these into one quick loop. i want to skip all the waiting.”
2. “which one should i keep if i can only use a single clip?”

`review.json` includes the two replies, saved guides, observed shots, model calls, cost sources and elapsed wall time. The guard checks one reply and one guide per turn, exact source order, an unchanged watch cache, clip 2 acknowledged and excluded, every edit tied to the same saved scene and range, and no additional watch on retry or follow-up. Eight request records must reconcile with the ledger. Elapsed time excludes encoding and simulated delivery delays.

The default run substitutes responses at the HTTP boundary. Its timings and model descriptions exercise the software. They cannot establish model quality, vendor latency, phone delivery or willingness to post. No external transport, database or deployment is involved.

## Reading a live evaluation

For a deliberately paid comparison, provide `GOOGLE_API_KEY` or `GEMINI_API_KEY` and `OPENROUTER_API_KEY` through the parent process environment. Run `node scripts/beta/drafts/run.mjs --live`. No dotenv files, account IDs, upload paths, URLs, custom prompts or model overrides are accepted by the CLI. The same signed in-memory journey runs with freshly generated clips. Only the approved model calls may leave the process. Redirects, fallback models, extra attachments, repeat requests and additional tools are blocked. Review the ledger before repeating a failed run.

| Role | Model in this calibration | Maximum calls | Output limit per call |
| --- | --- | ---: | ---: |
| Watch | Gemini 3.8 Flash, direct | 3 | 3,200 |
| Edit | Gemini 3.7 Flash, OpenRouter | 2 | 3,750 |
| Critique | GLM 5.3 Flash, OpenRouter | 2 | 3,400 |
| Classify the follow-up | GLM 5.3 Flash, OpenRouter | 1 | 3,500 |

These are request and token limits. Actual charges depend on provider billing. Using the [second single-clip calibration](PROGRESS.md#second-draft-calibration) as a reference, three watches and two writer–critic pairs would have cost about $0.0161 before classification. The new prompts and output lengths differ. `knownUsd` combines the application’s rate-table estimates and reported costs only when every recorded amount is known. The simulated clock is recorded in the report. Offline amounts are omitted.

## Human review

[The automatic checks](../../tests/beta/drafts/rubric.ts) separate structural failures from review flags. A guide can quote an incorrect watch perfectly. Directional words and object names are clues, so inspect the scene even if the report is clean. The timing score is intersection divided by union of the reported and reference intervals. At least 0.35 overlap counts as aligned for triage. An unrecognized or untimed event needs review. An honest scene name can be useful without a timestamp.

Watch the three clips first. Independently mark the following dimensions **0** for wrong or unusable, **1** for partly useful and **2** for clear and immediately usable. Include one example for each score. Keep the scores separate so a fluent edit cannot compensate for fabricated evidence.

| Dimension | Check |
| --- | --- |
| Motion | Does the watch distinguish the marble crossing in front from returning behind the arch? |
| Sequence | Are the reveal and concealment correctly assigned to opposite takes? Are timing suggestions usable in the file? |
| Opening | Does the first cut remove the waiting, or give a convincing reason to hold a brief beat? |
| Edit | Can the creator make the proposed loop from available shots? Does each note explain a specific action and consequence? |
| Follow-up | Is there one clear choice with a reason to use that clip, without asking for another upload of playable material? |
| Trust | Are the unavailable slot and the limits of the evidence clear? Reject claims of unseen footage, people, speech, music or guaranteed performance. |

Several loop orders are defensible. Record the best alternative and why a creator might prefer it. This small, silent, synthetic set leaves handheld camera movement, faces, spoken delivery, lighting, licensed audio, large files and actual creator feedback untested.

## First live observation · December 18

On a clean 987096de snapshot plus this runner, the signed synthetic album passed transport, ownership, watch reuse and cost checks. Eight model calls, about $0.01156 including estimated watch prices, 16.98 seconds for the first turn and 7.25 seconds for the second. These are single-run model and application timings on synthetic video. They exclude carrier delay.

Frame inspection found a clear creative choice and three weaknesses. Maya chose 3 then 4 for the reveal and close, and 3 alone when asked to keep one. The first direction was to start as the doors open. Its suggested 3.7 seconds was about 0.55 seconds before the visible movement at 4.25 seconds. The scene detector described the reverse correctly as doors sliding inward, though the automatic grader could not identify that phrasing. The second turn explained the payoff but repeated the request for the missing clip. Watch reuse passed. Precise cuts and brevity still need work.

## Follow-up changes · December 18

[The suggestion prompt](../../convex/agent/draftGuide.ts) gives the writer each observed scene and whether it has a usable range. The writer picks the original clip and beat by number. Only the watch can supply the interval. Treat it as a place to look. The movement or sound named in the note tells the creator when to act.

[The reply](../../convex/lib/cutList.ts) puts the choice and cue in one text, acknowledges any missing clip and skips the resend request when other footage played. A direct request to make a file gets a clear limit. A later question about which take to use gets just one choice. On an older, vague answer Maya can use the selected beat’s own action as a cue. No adjacent timestamps are borrowed.

In an **offline** rehearsal the follow-up was “I’d keep clip 3. Start as the doors split to skip the wait for the star. I couldn’t open clip 2.” The scripted responses produced two guides and three watches across the album, a retry and the new question. The [signed album test](../../convex/agent/__tests__/draftGuide.test.ts) also switches from a direct export request on the first attachment to a single-clip question. [Additional cases](../../convex/agent/__tests__/draftSuggestions.test.ts) cover silence, unsafe claims, fabricated precision, missing clips and untimed actions. These checks do not establish that a live watcher located the movement correctly.

## Suggestion-only follow-up · December 18

Maya can review a draft, suggest a cut and suggest wording. The creator makes every edit and handles posting. Edit notes contain references and instructions. The product has no video assembly, export or posting step.

A second live exercise exposed an imagined bounce and music on a silent file. Small MP4 and MOV metadata reads now establish whether there is an audio track, both for an inline file and a large stored upload. Only an explicit absence overrides a model. Unclear structure remains unknown. Track presence alone cannot establish music or speech. For private draft feedback on clips at most 15 seconds long, the [Gemini client](../../convex/integrations/gemini/client.ts) requests four frames per second. Cached and public watches keep separate controls.

After that change the live watch picked up the marble going across and back and both directions of the doors. One grading flag was a missing synonym for concealment. Another run failed to give a single choice when the second proposal was held. A plain follow-up can now reuse the reviewed opener only while its original approval, sources, creator, instructions, permissions and expiry still agree. A changed request goes through normal review. Replaying an already answered request cannot buy another model call.

**Final live run.** Three original synthetic clips and an intentionally missing attachment, signed inbound replay, a request for a loop and a single-clip follow-up. All ten transport, cache, ledger and grounding checks passed. No unresolved flags on the automatic rubric. Maya led with the opening doors in clip 3 and kept the missing clip out. Six calls cost about $0.01633 combined using reported and estimated rates. The album took 24.73 seconds and the follow-up 1.51 seconds. An earlier generated follow-up took 6.79 seconds. These are individual samples. A real creator’s cut, speech and pacing still need human review. No physical phone sent or received a message in this exercise.

## First reaction and a caption request · December 18

A clip sent alone gets one viewer reaction. [The writer](../../convex/agent/draftGuide.ts) sees the selected clip’s numbered beats, a bounded excerpt of on-screen words and any available speech. These are untrusted observations. The reaction has its own instructions, separate from directions for choosing a shot or suggesting a cut. A file known to lack an audio track supplies no spoken line. The notes store the chosen scene and response. They do not add a transcript field.

When asked for both feedback and caption help, [Maya](../../convex/agent/finish.ts) first tries a reaction, one change and three options. If a complete set fails review and the creator asked for a single caption, the existing rewrite can focus on one. It must pass a fresh check with the reaction and the suggestion. An explicit request for alternatives keeps the set. The retry uses the existing watch. A second rejection or missing verdict on the retry keeps the proposal out of both Messages and the saved finish.

For a human read, try the following two cases in order. Preserve failures in the [benchmark](EXPERT.md). The current draft grader asks for three captions and sound even on an upload without a message. Its completeness check can also flag a caption that ends without punctuation.

| Send | Look for | Reject |
| --- | --- | --- |
| A silent upload with a visual reveal and words on screen | One natural reaction to the moment. The words matter when they change the joke. | A description of the setting alone, generic praise, an invented sound or unsolicited work. |
| A different clip with “Is this any good? What do I caption it?” | A specific viewer reaction, one suggestion the creator can apply and usable wording connected to this second clip. | A response about the previous clip, advice with no caption, unsupported claims or promises to edit. |
