/**
 * Short answers to two narrow situations where guessing can cost a creator
 * money. Care, account recovery and mixed requests keep their own context.
 */
export type CreatorAdvice = { reason: "upfront" | "rewards"; body: string };

// https://consumer.ftc.gov/consumer-alerts/2024/03/influencers-spot-job-scam
const upfront =
  "I’d hold off. Paying upfront to land a brand deal is a common scam tactic. Don’t send money, codes or payment details.\n---\nFind the brand’s website yourself and email the address listed there to confirm the offer. Skip the links in the DM.";

// The launch announcement is historical, not an authoritative live eligibility
// check. https://newsroom.tiktok.com/introducing-the-new-creator-rewards-program/?lang=en
const rewards =
  "TikTok listed 10,000 followers and 100,000 views in 30 days for Creator Rewards at launch in 2024. Age, region and account rules also apply.\n---\nThe rules can change. Look for Creator Rewards in TikTok Studio to see what applies to your account.";

export function creatorAdvice(body: string): CreatorAdvice | null {
  const text = body.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
  if (
    text.length > 520 ||
    /\b(?:hacked|locked out|can't log in|stolen|already (?:paid|sent)|i (?:paid|sent|lost|gave)|chargeback|refund|dispute)\b/.test(
      text,
    )
  )
    return null;

  const offer = /\b(?:brand|sponsor(?:ship)?|ambassador|collab(?:oration)?|agency|recruiter|partnership|paid post)\b/.test(
    text,
  );
  const requested =
    /\b(?:ask(?:ed|ing)? me to|want(?:s)? me to|i (?:need|have|got) to|i gotta|i must|should i|do i|they (?:ask(?:ed|ing)?|want|need|charge|require)|have me)\b.{0,34}\b(?:pay|send|cover|wire|transfer|buy|purchase|deposit|fee)\b(?! (?:me|us)\b)/.test(
      text,
    );
  const fee =
    /\b(?:shipping|postage|fee|deposit|up ?front|gift card|starter kit|buy (?:the|their|a) product|pay to join|pay .{0,16}first)\b/.test(
      text,
    );
  const counter =
    /\b(?:i (?:don't|do not|won't|never) (?:need to |have to )?pay|no (?:fees?|up ?front)|don't (?:need|have) to (?:pay|send|buy)|(?:they|brand) (?:have to |will )?(?:pay|cover) (?:the )?shipping)\b/.test(
      text,
    );
  if (offer && requested && fee && !counter) return { reason: "upfront", body: upfront };

  // No threshold for a different program, a brand's contract or an estimate
  // of how much the creator might earn. Handle only the follower question.
  if (
    text.length > 165 ||
    /\b(?:shop|affiliate|brand|deal|live|gifts?|music|sponsor|sell|one|instagram|youtube|ad|how much|views|country|tax|studio|under|teen|years? old)\b/.test(
      text,
    )
  )
    return null;
  const count =
    /\b(?:how many (?:tiktok )?followers?|follower (?:minimum|requirement|count|threshold)|minimum (?:number of )?followers?)\b/.test(
      text,
    );
  const program =
    /\bcreator rewards?\b/.test(text) ||
    (/\btik ?tok\b/.test(text) && /\b(?:earn money|paid|pay me|moneti[sz](?:e|ation)|make money)\b/.test(text));
  return count && program ? { reason: "rewards", body: rewards } : null;
}
