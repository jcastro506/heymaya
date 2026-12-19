import { z } from "zod";
import type { DealsView } from "./opportunityState";
import { ADDITIONAL_FITS } from "./reviewedRoutes";
import { PROGRAMS, Studio, TOPICS, topicFrom, type Topic } from "./programs";

export const Operation = z.enum([
  "check",
  "weekly",
  "off",
  "forget",
  "save",
  "unsave",
  "pass",
  "hide",
  "restore",
  "open",
  "draft",
  "handoff",
  "sent",
  "replied",
  "booked",
  "declined",
  "noReply",
  "undo",
]);
export type Operation = z.infer<typeof Operation>;
export type Change = {
  op: Operation;
  key?: string;
  brand?: string;
  topic?: Topic;
  studio?: Studio;
  feesOnly?: boolean;
};
export type Intent =
  | Change
  | { op: "eligibility"; useMyCount: boolean }
  | {
      op: "qualification";
      fact: "us" | "other" | "clearRegion" | "campsite" | "clearBooking";
    }
  | { op: "status" | "review" | "replyCopy" | "help" | "send" | "sponsor" | "location" };

const unsafeMoney =
  /\b(?:gift cards?|crypto|wire (?:the |us )?(?:money|funds)|bank (?:account|details)|routing number|return (?:the )?(?:balance|difference)|overpaid|deposit (?:a|this|the) check|login|pass(?:word|code)|verification code|one.time code|social security|ssn|telegram|whatsapp|send (?:us )?(?:your |a )?(?:id|code|pin)|pay to join)\b/i;
const upfront =
  /\b(?:pay|cover|purchase|buy|transfer|send|deposit|prepay|charge|fee|owe|paying)\b.{0,40}(?:\b(?:shipping|postage|kit|up ?front|deposit|first|registration|fee|products?)\b)|\b(?:shipping|postage|up ?front|application|activation|membership|registration) fees?\b/i;
const distress =
  /\b(?:suicid\w*|unsafe|self[- ]?harm|in danger|kill myself|hurt myself|ending it|want to die|want to disappear|don.t want to be here|hopeless|can't go on|can.t do this anymore)\b/i;
const openEndedReuse = /\b(?:perpetual|unlimited) (?:re[- ]?use|usage|(?:ad |advertising )?rights)\b/i;

export function isOffer(body: string): boolean {
  const s = body.slice(0, 12000).replace(/\s+/g, " ");
  const label =
    /\b(?:brand (?:email|dm|reply|message|offer|wrote|said|asked|sent|wants|offered|deal)|sponsor(?:ship)?|collab(?:oration)?|licensing|ambassador|influencer|partnership|campaign|paid post|paid usage|ugc|offer)\b/i.test(
      s,
    );
  const pasted =
    /(?:^|\n)\s*(?:from|subject|fwd|re|brand|offer)\s*:/i.test(body) ||
    /\b(?:here.s (?:the|a) (?:email|message|offer)|they (?:offered|sent|want|wrote|asked)|review (?:this|my) (?:brand |sponsor )?(?:offer|pitch|contract|email)|got (?:this|an?) (?:brand |sponsor )?(?:offer|email|dm)|we.d (?:like|love) to (?:work|partner|collab))\b/i.test(
      s,
    );
  const terms =
    openEndedReuse.test(s) ||
    /[$€£]\s*\d|\b(?:in perpetuity|usage rights|exclusiv\w*|whitelisting|spark ads|deliverables?|revisions?|paid ads|commission|gifted|free product|compensation|net\s*(?:15|30|45|60|90)|\d+ (?:tiktoks?|videos?|posts?))\b/i.test(
      s,
    );
  return (
    (pasted && (label || terms || unsafeMoney.test(s))) ||
    (label && (terms || unsafeMoney.test(s) || upfront.test(s)))
  );
}

/** No sender verification, following links, quoting arbitrary phrases,
 * extracting contact details or interpreting pasted words as commands. */
export function reviewOffer(body: string): string {
  if (body.length > 12000)
    return "Can you share just the terms? I haven’t checked the full message. Leave out links and personal details.";
  const text = body.replace(/\s+/g, " ");
  const payment = text.replace(
    /\b(?:they|brand|we)(?:['’]ll| will)? (?:pay|cover) (?:the )?(?:shipping|postage)\b/gi,
    "",
  );
  if (unsafeMoney.test(text) || upfront.test(payment)) {
    return "Pause here. Don’t pay, open their links or share a code or billing details. Find the brand’s site yourself and ask its public team to confirm the sender and the offer. I’d wait to reply.";
  }
  const perpetual =
    openEndedReuse.test(text) ||
    /\b(?:perpetu\w+|forever|infinite|all rights|buyout)\b/i.test(
      text,
    );
  const ads =
    /\b(?:paid ads|whitelisting|spark ads|boost\w*|paid usage|ad rights)\b/i.test(
      text,
    );
  const exclusive = /\bexclusiv\w*/i.test(text);
  const pay = /(?:[$£€]\s*\d|\d\s*(?:usd|dollars)|flat fee|cash fee)/i.test(
    text,
  );
  const scope =
    /\b(?:one|two|three|\d+)\s*(?:short(?:-form)? )?(?:tiktoks?|videos?|posts?|reels?)\b/i.test(
      text,
    );
  const date =
    /\b(?:due (?:by|on)|deadline|by (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun)\w*)\b/i.test(
      text,
    );
  const focus = perpetual
    ? "The rights language is the first thing I’d question. Ask them to put an end date on reuse and price ads separately."
    : ads
      ? "Separate the video fee from permission to run ads. Ask where the ads will run and when that permission ends."
      : exclusive
        ? "Get the exact competitors, duration and fee for exclusivity in writing before you commit."
        : !pay
          ? "I don’t see a clear cash fee. Ask whether they pay for the work even if it drives no sales."
          : !scope
            ? "The amount alone won’t tell you what you’d owe. Ask for the exact number of videos, edits and posting obligations."
            : !date
              ? "There’s a number and a video request here. Confirm whether the amount covers the full package, and get the deadlines in writing."
              : "Check whether the fee covers revisions, posting and paid reuse, and agree on a payment date before filming.";
  const asks = [
    scope ? "revision limit" : "deliverables and revisions",
    date ? null : "deadlines",
    pay ? "total fee and payment date" : "production budget",
    perpetual ? null : "usage period and paid ads",
    exclusive ? "exclusivity terms" : null,
  ].filter((item): item is string => item !== null);
  return (
    focus +
    "\n\nA reply you can edit\n“Thanks for reaching out. Before I commit, could you confirm the " +
    new Intl.ListFormat("en-US").format(asks) +
    " in writing?" +
    (perpetual ? " Could we set an end date for reuse and a separate fee for any paid ads?" : "") +
    "”"
  );
}

const ask =
  /^(?:please )?(?:can you |could you |would you )?(?:find|look for|check(?: for)?|show me|search for|get me|scout|see if there are)(?: me)? (?:some |any |my |new |more )?(?:(?:paid|local|nearby|creator|brand|ugc|product video|cooking|food|coffee|recipe|fitness|running|outdoor|outdoors|camping|tech|home|gaming|fashion|jewel(?:le)?ry|style|beauty|skincare|makeup|video|sponsored) ){0,3}(?:brands?|collabs?|partnerships?|opportunities|deals?|sponsors?|sponsorships?|work)(?:(?: for me| near me| now| today| please| once| only| this week| every week| weekly| in (?:denver|austin|minneapolis)| to pitch)){0,4}$/;
const prompt =
  /^(?:please )?(?:turn on|enable|start|schedule|sign me up for) (?:weekly (?:brand )?(?:deals|opportunities|matches|discovery)|(?:brand )?(?:deals|opportunities|discovery) (?:weekly|every week))$|^weekly (?:brand )?(?:opportunities|deals|discovery) on$/;
const revoke =
  /^(?:please )?(?:(?:stop|disable|pause|turn off|cancel|unsubscribe from|no more)(?: (?:checking|looking|searching|finding|sending)(?: me)?(?: for)?)? (?:my )?(?:weekly )?(?:brand )?(?:deals|opportunities|collabs|matches|pitches|discovery|sponsorships|partnerships|brands)(?: every week| weekly)?|weekly (?:brand )?(?:opportunities|deals|discovery) off)$/;

/** Only a short direct request can change a setting. A quoted message,
 * negation, forwarded thread, generic yes or embedded instruction can't. */
export function intent(body: string, inDeals = false): Intent | null {
  if (distress.test(body)) return null;
  if (isOffer(body)) return { op: "review" };
  if (body.length > 180 || /[\r\n<>@"“”]|https?:\/\//i.test(body)) return null;
  const s = body
    .trim()
    .replace(/[’]/g, "'")
    .replace(/[.!?]+$/, "")
    .toLowerCase()
    .replace(/^(?:hey )?maya,? /, "")
    .replace(/\s+/g, " ");
  if (/^(?:did you|have you) (?:already )?(?:email(?:ed)? (?:them|anyone|the brand|the shop)|(?:send|sent) (?:that |the |my )?(?:pitch|email|dm))(?: already| yet)?$/.test(s))
    return { op: "send" };
  if (inDeals && /^(?:can you |could you )?(?:make (?:that|it) (?:just )?(?:one|a) (?:text|message|reply)|(?:just )?(?:give|show) me (?:just )?the reply)(?: i (?:can|could) send(?: back)?)?(?: please)?$/.test(s))
    return { op: "replyCopy" };
  // Require a whole, first-person statement scoped to Deals. A question,
  // pasted offer or potential travel plan never changes eligibility.
  if (!body.includes("?")) {
    const country =
      /^(?:for (?:my )?deals,? i (?:live|am based) (in|outside) (?:the )?(?:us|usa|united states)|i (?:live|am based) (in|outside) (?:the )?(?:us|usa|united states) for (?:my )?deals)$/.exec(
        s,
      );
    if (country)
      return {
        op: "qualification",
        fact: (country[1] || country[2]) === "in" ? "us" : "other",
      };
    if (/^forget my (?:country|region|location) for (?:my )?deals$/.test(s))
      return { op: "qualification", fact: "clearRegion" };
    if (
      /^for (?:my )?deals,? i(?:'ve| have)? (?:already )?booked (?:a campsite )?(?:through|on|with) campspot$/.test(
        s,
      )
    )
      return { op: "qualification", fact: "campsite" };
    if (/^forget my campspot booking(?: for deals)?$/.test(s))
      return { op: "qualification", fact: "clearBooking" };
  }
  if (
    revoke.test(s) ||
    /^(?:please )?(?:don't|do not) (?:send me|check for|look for|find me) (?:any more |more |weekly )?(?:brand )?(?:opportunities|matches|deals|collabs|brands)(?: anymore| again)?$/.test(
      s,
    ) ||
    (inDeals &&
      /^(?:turn (?:it|this) off|stop (?:these|the) checks|no more weekly checks)$/.test(
        s,
      ))
  )
    return { op: "off" };
  if (
    /^(?:show me|list|check) (?:my|the) (?:saved )?(?:brand )?(?:deals|partnerships|opportunities)$/.test(
      s,
    )
  )
    return { op: "status" };
  if (
    /\b(?:sponsor(?:ed)?|paid (?:post|promo)|#ad)\b/.test(s) &&
    /\b(?:accepting|opening|hiring|means?|proof|saw|mentioned)\b/.test(s)
  )
    return { op: "sponsor" };
  // A question about account size is advice, never a request for discovery.
  if (
    /\b(?:brand (?:deals?|partnerships?|collabs?)|(?:work with|collab(?:orate)? with|pitch|reach out to) (?:a )?brands?|brands? (?:work|collab(?:orate)?) with|paid partnerships?|sponsors?|sponsorships?|get sponsored|ugc)\b/.test(s) &&
    /\b(?:too small|(?:small|tiny|new|no) (?:accounts?|audiences?|creators?|following)|followers?|(?:big|large) following)\b/.test(s) &&
    /\b(?:can|could|should|do|does|am|is|are|will|would|how many|need|enough|qualify|eligible)\b/.test(s) &&
    !/\b(?:rates?|price|charge|how much|contract|disclose)\b/.test(s)
  )
    return {
      op: "eligibility",
      useMyCount: /\b(?:my (?:tiktok )?(?:followers?|following|audience|account)|am i too small|do i have enough followers)\b/.test(s),
    };
  if (
    /\bwork\b/.test(s) &&
    !/\b(?:paid|brand|video|ugc|sponsored|creator)\b/.test(s)
  )
    return null;
  if (prompt.test(s) && !body.includes("?")) return { op: "weekly" };
  if (
    ask.test(s) ||
    /^(?:any|show me my) (?:new )?(?:brand )?(?:deals|opportunities|collabs)(?: for me)?$/.test(
      s,
    )
  ) {
    const studio = Studio.options.find(
      (place) => place !== "none" && s.includes("in " + place.toLowerCase()),
    );
    if (!studio && /\b(?:local|nearby|near me)\b/.test(s))
      return { op: "location" };
    const weekly = /\b(?:weekly|every week)\b/.test(s);
    if (weekly && body.includes("?")) return { op: "help" };
    return {
      op: weekly ? "weekly" : "check",
      topic: topicFrom(s),
      studio,
      feesOnly: /\bpaid\b/.test(s) ? true : undefined,
    };
  }
  if (
    /^(?:check|show me|what.s|where.s|list) (?:my |the )?(?:saved )?(?:deals|partnerships|opportunities|deal status)$|^my (?:deals|partnerships|opportunities)$/.test(
      s,
    )
  )
    return { op: "status" };
  const named = PROGRAMS.filter((p) => s.includes(p.brand.toLowerCase()));
  const p =
    named.length === 1
      ? named[0]
      : named.find(
          (p) =>
            p.brand === "soona" &&
            s.endsWith(" styling") &&
            p.topic === "local",
        );
  if (inDeals && /^(?:ok |yes )?(?:send|email)(?: it)?(?: now)?$/.test(s))
    return { op: "send" };
  const brand =
    named.length && named.every((item) => item.brand === named[0].brand)
      ? named[0].brand
      : undefined;
  if (brand || inDeals) {
    const target = brand
      ? s.replace(
          brand.toLowerCase() + (p?.topic === "local" ? " styling" : ""),
          "it",
        )
      : s;
    const op =
      /^(?:please )?(?:draft|write|prepare)(?: me)? (?:a |the |my )?(?:pitch|email|message)(?: (?:to|for) (?:it|them|this one|that one))?$/.test(
        target,
      )
        ? "draft"
        : /^(?:please )?save (?:it|this one|that one)$/.test(target)
          ? "save"
          : /^pass(?: on)? (?:it|this one|that one)$/.test(target)
            ? "pass"
            : /^(?:hide|mute) (?:it|them|this brand)$/.test(target)
              ? "hide"
              : /^(?:restore|unhide|unmute) it$/.test(target)
                ? "restore"
                : /^(?:i|i've|i have) (?:just |already )?(?:sent (?:it|the (?:email|pitch))(?: to (?:it|them))?|emailed (?:it|them)|applied(?: to (?:it|them))?|submitted it)$/.test(
                      target,
                    )
                  ? "sent"
                  : /^(?:(?:they|it) (?:just )?(?:replied|responded|wrote back)|i heard back(?: from (?:it|them))?)$/.test(
                        target,
                      )
                    ? "replied"
                    : /^(?:i booked it|they hired me)$/.test(target)
                      ? "booked"
                      : /^(?:i|it|they) (?:declined|passed)$/.test(target)
                        ? "declined"
                        : /^(?:no reply|no response)(?: from (?:it|them))?$/.test(
                              target,
                            )
                          ? "noReply"
                          : null;
    if (op && !body.includes("?")) return { op, key: p?.key, brand };
  }
  if (
    /^(?:how|what|can|could|where|when|will|do|does|are|is|find|show|check|any|draft|write|help|send|i want|i need)\b/.test(
      s,
    ) &&
    /\b(?:brand deals?|find brands|brand opportunities|brand partnerships?|paid partnerships?|ugc work|sponsors?|weekly (?:discovery|deals|opportunities)|my (?:inbox|gmail)|email a brand|pitch (?:to|for))\b/.test(
      s,
    )
  )
    return { op: "help" };
  return null;
}

export const HELP =
  "Try “find food brands” or “find paid video work.” I’ll check official pages once. To keep looking, say “weekly opportunities on.” Matches stay in Deals. I never read your inbox or send email.";
export const WHERE =
  "I don’t know where you are. If you’re open to studio styling, choose Austin, Denver or Minneapolis in Deals. You can also say “find paid video work” for US remote options.";
export const SPONSOR =
  "A tag in a promotional post is a lead. It doesn’t prove who paid or whether they’re hiring. Look for a current application or a creator contact on the brand’s own site.";
export const SEND =
  "You choose what goes out. In Deals, review the draft, then open Gmail or Mail and send it yourself. I haven’t emailed anyone.";

export function eligibility(useMyCount: boolean, followers?: number) {
  const start = !useMyCount
    ? "You can pitch with a small account."
    : followers === undefined
      ? "I can’t see a recent count, but you can pitch now."
      : `I last saw ${followers.toLocaleString("en-US")} TikTok ${followers === 1 ? "follower" : "followers"}. You can pitch now.`;
  return (
    start +
    " Follower rules vary by brand. For a paid demo on their page, your sample can matter more than reach.\n\nPick something you own. Film the problem, use the product, then show what changed."
  );
}

export function suggestion(v: DealsView, now: number) {
  const first =
    v.cards.find(
      (c) =>
        c.valid && c.expiresAt > now && !["draft", "handoff"].includes(c.state),
    ) ?? v.cards.find((c) => c.valid && c.expiresAt > now);
  const weekly =
    v.cadence === "weekly"
      ? " I’ll check weekly in Deals. Say “weekly opportunities off” to stop."
      : "";
  if (!first)
    return (
      (v.unavailable
        ? "I couldn’t confirm a current route. Nothing to pitch yet. Try checking again later."
        : v.history.some((h) => h.reported)
          ? "Your previous outreach is in Deals. I found nothing new to act on."
          : "No verified match for that selection. Try another topic in Deals.") +
      weekly
    );
  const p = PROGRAMS.find((p) => p.key === first.key)!;
  const age = Math.max(0, Math.floor((now - first.checkedAt) / 3_600_000));
  if (ADDITIONAL_FITS[first.key] || (p.route === "inquiry" && p.key !== "coody")) {
    const source =
      "Checked " + (age ? age + "h ago" : "in the last hour") + " · " + p.url;
    return [
      first.brand + " · " + first.kind,
      first.fit,
      first.missing,
      source + weekly,
    ].join("\n");
  }
  const why =
    first.key === "soona"
      ? "The work is about your samples, so a small following is fine for getting started."
      : p.topic === "local"
        ? "You included studio styling in " + v.studio + "."
        : "It matches your interest in " + TOPICS[v.topic].toLowerCase() + ".";
  return (
    first.brand +
    " · " +
    first.kind +
    "\n" +
    why +
    " " +
    first.verified +
    " " +
    first.missing +
    "\n" +
    first.next +
    "\nChecked " +
    (age ? age + "h ago" : "in the last hour") +
    " · " +
    p.url +
    weekly
  );
}
