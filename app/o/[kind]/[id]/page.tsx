import Link from "next/link";
import { Article } from "../../../landing/Site";

// A shared link in an unsigned browser must never expose the creator’s work.
// The item ID is deliberately ignored, including in variant copy and links.
export default async function OpenInApp({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind } = await params;
  const what = kind === "idea" ? "an idea" : kind === "post" ? "a post" : "a private item";
  return (
    <Article privateLink label="Shared from Maya" title="Open this on your iPhone">
      <p className="article-lede">
        This link opens {what} in the Maya app. Sign in to your account, then tap the original link on your iPhone.
      </p>
      <p>
        Need the app?{" "}
        <Link href="/join" prefetch={false}>
          See the invitation steps
        </Link>{" "}
        or <Link href="/support">get help</Link>.
      </p>
    </Article>
  );
}
