import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../../", import.meta.url));
export const target = "precise-canary-781";
export const endpoint = "https://" + target + ".convex.cloud";
export const cli = "1.45.0";
export const installed = () => JSON.parse(readFileSync(root + "node_modules/convex/package.json", "utf8")).version;

// Only these app calls and invitation/pairing controls may leave the CLI pipe.
// Assert the expected access boundary independently of the local source.
export const scope = {
  "onboarding/start:ensureCreator": "public Mutation",
  "onboarding/start:progress": "public Query",
  "onboarding/beta:redeem": "public Mutation",
  "onboarding/beta:configure": "internal Mutation",
  "onboarding/beta:issue": "internal Action",
  "onboarding/beta:revoke": "internal Mutation",
  "core/aiConsent:set": "public Mutation",
  "core/aiConsent:mayUse": "internal Query",
  "core/pairing:createPairingLink": "public Mutation",
  "core/pairing:claimPairingByPhone": "internal Mutation",
  "core/imessage:receiveInbound": "internal Mutation",
  "core/imessage:markOptedOut": "internal Mutation",
  "core/imessage:sendRaw": "internal Action",
  "core/imessage:deliver": "internal Action",
  "onboarding/starter:create": "public Mutation",
  "onboarding/starter:fromText": "internal Mutation",
  "ui:today": "public Query",
  "ui:project": "public Mutation",
  "ui:ideas": "public Query",
  "ui:settings": "public Query",
  "ui:updateSettings": "public Mutation",
  "ui:opportunities": "public Query",
  "partnerships/opportunities:update": "public Mutation",
  "core/preferences:creative": "public Query",
  "core/preferences:setFilming": "public Mutation",
  "core/learning:promotion": "public Mutation",
  "connections/zernio:status": "public Query",
  "connections/zernio:disconnect": "public Action",
};
const digest = (value) =>
  createHash("sha256")
    .update(
      JSON.stringify(value, (_k, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest("hex");

export function summarize(spec, at = Date.now()) {
  if (spec?.url !== endpoint || !Array.isArray(spec.functions)) throw Error("Wrong endpoint or malformed response");
  const signatures = {};
  for (const row of spec.functions) {
    if (typeof row?.identifier !== "string") continue;
    const name = row.identifier.replace(/\.js:/, ":");
    if (!Object.hasOwn(scope, name)) continue;
    if (Object.hasOwn(signatures, name)) throw Error("Duplicate function");
    const access = row.visibility?.kind + " " + row.functionType;
    if (
      !/^(public|internal) (Query|Mutation|Action)$/.test(access) ||
      typeof row.args?.type !== "string" ||
      (row.returns != null && typeof row.returns?.type !== "string")
    )
      throw Error("Malformed signature");
    signatures[name] = { access, args: digest(row.args), returns: row.returns == null ? null : digest(row.returns) };
  }
  if (!Object.keys(signatures).length) throw Error("No recognizable metadata");
  return { format: 1, source: "function-spec", url: endpoint, at, signatures };
}

export function compare(local, remote, now = Date.now()) {
  if (
    remote?.format !== 1 ||
    remote.source !== "function-spec" ||
    remote.url !== endpoint ||
    !Number.isSafeInteger(remote.at) ||
    remote.at > now ||
    remote.at < now - 15 * 60_000 ||
    !remote.signatures ||
    Object.keys(remote.signatures).some((k) => !Object.hasOwn(scope, k))
  )
    throw Error("Unusable metadata");
  const differences = {};
  for (const [name, expected] of Object.entries(local.signatures)) {
    const actual = remote.signatures[name];
    const mismatches = actual ? ["access", "args", "returns"].filter((k) => expected[k] !== actual[k]) : ["missing"];
    if (mismatches.length) differences[name] = mismatches;
  }
  return differences;
}
