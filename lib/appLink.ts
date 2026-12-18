/**
 * A download never grants a seat. The public handoff is explicit even when
 * an Apple URL exists. Never forward incoming referral or invitation data.
 */
export type AppLink =
  { kind: "store"; url: string; appId: string } | { kind: "beta"; url: string } | { kind: "none" } | { kind: "paused" };

type Env = Record<string, string | undefined>;

function destination(input: string | undefined): string | null {
  if (!input || !/^https:\/\/[A-Za-z.]+\//.test(input.trim()) || /[\\\s]|\.\.|%/u.test(input.trim().split(/[?#]/)[0]))
    return null;
  try {
    const url = new URL(input.trim());
    if (url.username || url.password || url.port || url.protocol !== "https:") return null;
    return url.origin + url.pathname.replace(/\/$/, "");
  } catch {
    return null;
  }
}

export function appLink(env: Env = process.env): AppLink {
  if (env.MAYA_BETA_INSTALL_STATE?.trim().toLowerCase() === "paused") return { kind: "paused" };
  const store = destination(env.NEXT_PUBLIC_APP_STORE_URL);
  const id = store?.match(
    /^https:\/\/apps\.apple\.com\/(?:[a-z]{2}\/)?app\/(?:[a-z0-9-]+\/)?id([1-9][0-9]{0,19})$/i,
  )?.[1];
  const explicit = env.NEXT_PUBLIC_APP_STORE_ID?.trim();
  if (store && id && (!explicit || explicit === id || explicit === "id" + id))
    return { kind: "store", url: store, appId: id };
  const beta = destination(env.NEXT_PUBLIC_TESTFLIGHT_URL);
  if (beta && /^https:\/\/testflight\.apple\.com\/join\/[a-zA-Z0-9]{6,32}$/.test(beta))
    return { kind: "beta", url: beta };
  // Staging is closed until an operator supplies a valid Apple link or
  // explicitly selects the invitation-only handoff for a private cohort.
  if (env.VERCEL_GIT_COMMIT_REF === "staging" && env.MAYA_BETA_INSTALL_STATE?.trim().toLowerCase() !== "private")
    return { kind: "paused" };
  return { kind: "none" };
}

export function supportEmail(env: Env = process.env) {
  const email = env.MAYA_SUPPORT_EMAIL?.trim();
  if (!email || email.length > 160 || email.includes("..") || email.includes(".@")) return null;
  return /^[a-z0-9][a-z0-9_+.-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i.test(email)
    ? email
    : null;
}
