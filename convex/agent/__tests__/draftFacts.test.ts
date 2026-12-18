import { describe, expect, it } from "vitest";
import { draftObservations, draftWatchPrompt } from "../finish";
import { draftFacts, NO_AUDIO_TRACK, silentVideoCard } from "../opinion";

const raw = {
  about: "A narrator describes a cabinet to music",
  spokenWords: "listen to this",
  hook: "A chime as two panels open.",
  payoff: "A gold star",
  onScreenText: "A star",
  audioNow: "music",
  audioDescription: "tense pop",
  voiceCarriesIt: true,
  beatDriven: true,
  pacing: { lengthSec: 8 },
  beats: [
    { scene: "Two doors slide open", start: 1, end: 2, confident: true },
    { scene: "A burst of music", start: 3, end: 4, confident: true },
    { scene: "The star rises", start: 4, end: 5, confident: true },
  ],
  extra: "invented",
};

describe("negative sound evidence", () => {
  it("uses the file facts only, never a media identifier, in a draft", () => {
    expect(draftFacts({ fileUri: "unused", duration: 8, hasAudio: false })).toEqual({ duration: 8, hasAudio: false });
    expect(draftFacts(new ArrayBuffer(12)).hasAudio).toBeUndefined();
    expect(draftWatchPrompt(true)).toContain(NO_AUDIO_TRACK);
    expect(draftWatchPrompt(false)).not.toContain(NO_AUDIO_TRACK);
  });

  it("keeps only visible evidence when a silent draft produces an imagined soundtrack", () => {
    expect(draftObservations(raw, { duration: 8, hasAudio: false })).toEqual({
      card: {
        about: "Two doors slide open",
        audioNow: "silent",
        voiceCarriesIt: false,
        beatDriven: false,
        payoff: "A gold star",
        onScreenText: "A star",
      },
      beats: [
        { scene: "Two doors slide open", start: 1, end: 2 },
        { scene: "The star rises", start: 4, end: 5 },
      ],
    });
  });

  it.each([undefined, true])("does not invent silence when hasAudio is %s", (hasAudio) => {
    const result = draftObservations(raw, { duration: 8, hasAudio });
    expect(result?.card).toMatchObject({ audioNow: "music", voiceCarriesIt: true, spokenWords: raw.spokenWords });
    expect(result?.card).not.toHaveProperty("extra");
    expect(result?.beats).toHaveLength(3);
    expect(draftObservations({ ...raw, audioNow: "silent" }, { hasAudio })?.card.audioNow).toBe("silent");
  });

  it("holds an observation made entirely of sounds or lacking supporting observations", () => {
    for (const scene of [
      "The doors clang shut",
      "Spoken dialogue starts",
      "Loud drumbeats",
      "A woman speaks",
      "A soft clink",
    ]) {
      expect(draftObservations({ ...raw, beats: [{ scene }] }, { hasAudio: false })).toBeNull();
    }
    expect(draftObservations(null, {})).toBeNull();
    expect(draftObservations({ about: "Only a voiceover" }, { hasAudio: false })).toBeNull();
    expect(draftObservations({ about: "The cabinet opens" }, { hasAudio: false })?.beats).toEqual([{scene:"The cabinet opens"}]);
  });

  it("does not pass an unsupported spoken hook to a separate critique", () => {
    expect(
      silentVideoCard({
        firstSecond: "A voice says hello",
        firstThree: "An empty arch",
        sound: { type: "music" },
        hook: { spokenLine: "hello" },
      }),
    ).toEqual({ firstThree: "An empty arch", sound: { type: "silent" } });
    expect(silentVideoCard({ firstSecond: "Loud music" })).toBeNull();
  });
});
