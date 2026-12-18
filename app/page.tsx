import Landing from "./landing/Landing";
import { pilot } from "./landing/platformCopy";
import { siteMetadata } from "./landing/siteMetadata";

// No smart banner or direct marketplace link. Read the invitation requirements
// before leaving Maya, without sending query parameters to another service.
export const metadata = siteMetadata("/", pilot.title, pilot.description);

export default function Home() {
  return <Landing />;
}
