import { appTabs, itemKinds } from "@/lib/appHandoff";

// Query-free paths for Messages only. Provider returns must reach the browser.
export function GET() {
  const team = process.env.APPLE_TEAM_ID?.trim();
  if (!team || !/^[A-Z0-9]{10}$/.test(team)) {
    return new Response("not configured", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const components = [
    ...appTabs.map((tab) => ({ "/": "/app/" + tab })),
    ...itemKinds.map((kind) => ({ "/": "/o/" + kind + "/*" })),
  ];
  return Response.json(
    { applinks: { details: [{ appIDs: [team + ".ai.heymaya.maya"], components }] } },
    { headers: { "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=3600" } },
  );
}
