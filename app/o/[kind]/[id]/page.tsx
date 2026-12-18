import { redirect } from "next/navigation";
import { itemKinds } from "@/lib/appHandoff";

// Defense in depth for direct route rendering. Proxy drops the ID before
// anything is rendered, including the serialized Next.js navigation state.
export default async function OpenInApp({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind } = await params;
  redirect("/open/" + (itemKinds.find((value) => value === kind) ?? "help") + "#maya");
}
