/**
 * Short answers to two narrow situations where guessing can cost a creator
 * money. Care, account recovery and mixed requests keep their own context.
 */
import { creatorRewardsReference, REWARDS_MINIMUMS } from "../knowledge/platforms";

export type CreatorAdvice = { reason: "upfront" | "rewards"; body: string };

// https://consumer.ftc.gov/consumer-alerts/2024/03/influencers-spot-job-scam
const upfront =
  "I’d hold off. Paying upfront to land a brand deal is a common scam tactic. Don’t send money, codes or payment details.\n---\nFind the brand’s website yourself and email the address listed there to confirm the offer. Skip the links in the DM.";

function rewards(at: number): string {
  const reference = creatorRewardsReference(at);
  if (!reference) {
    return "I can’t confirm the current follower minimum. Look for Creator Rewards in TikTok Studio to check the rules where you live.";
  }
  const checked = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" })
    .format(Date.parse(reference.verifiedOn));
  return `For U.S. Creator Rewards, TikTok lists at least ${REWARDS_MINIMUMS} (checked ${checked}).\n---\nIt’s 18+ with a Personal account in good standing. Original public videos must be at least a minute. Rules can change, so check TikTok Studio for your region.`;
}

export function creatorAdvice(body: string, at = Date.now()): CreatorAdvice | null {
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
    /\b(?:shop|affiliate|brand|deal|live|gifts?|music|sponsor(?:ship)?|sell|one|instagram|youtube|ad|how much|views|country|tax|studio|under|teen|years? old|effects?|creator fund|subscriptions?|marketplace|pulse|series)\b/.test(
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
  if (!count || !program) return null;
  // A U.S. phone number says nothing about residency. Leave other regions,
  // account changes, specific ages and individual applications in context.
  if (
    /\d|\b(?:age|minor|business|organization|organisation|personal|account|switch|outside|abroad|region|qualify|eligible|approved|denied|rejected)\b/.test(text) ||
    /\b(?:in|from) (?!(?:the )?(?:u\.?s\.?a?|united states|tik ?tok)\b)/.test(text)
  ) return null;
  return { reason: "rewards", body: rewards(at) };
}
