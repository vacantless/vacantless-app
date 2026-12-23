import { redirect } from "next/navigation";
import { getCurrentOrg } from "@/lib/org";
import { Briefing } from "@/components/briefing/briefing";

export const dynamic = "force-dynamic";

// S884a, S884b: the full record behind the briefing on the home page. The same
// component, showing every state. Reads only; decisions are made in place.
export default async function ActivityPage(props: { searchParams: Promise<{ done?: string }> }) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  return <Briefing orgId={org.id} variant="record" done={typeof searchParams.done === "string" ? searchParams.done : null} />;
}
