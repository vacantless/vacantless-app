import { createClient, getRequestUser } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { ownAccountToOpen } from "@/lib/own-account";
import { OpenInOwnAccount } from "@/components/open-in-own-account";

/**
 * S879c: call right after a record page loads its row. Returns the "Opening
 * this in <account>" screen when the record belongs to another account of
 * this login; null when the page should render as usual.
 */
export async function ownAccountGate(recordOrgId: string | null | undefined) {
  const [org, user] = await Promise.all([getCurrentOrg(), getRequestUser()]);
  if (!org || !user || !recordOrgId || recordOrgId === org.id) return null;
  const supabase = createClient();
  const { data: rows } = await supabase
    .from("memberships")
    .select("organization_id")
    .eq("user_id", user.id);
  const memberOrgIds = ((rows ?? []) as { organization_id: string | null }[])
    .map((r) => r.organization_id)
    .filter((id): id is string => !!id);
  const target = ownAccountToOpen({ recordOrgId, currentOrgId: org.id, memberOrgIds });
  if (!target) return null;
  const { data: o } = await supabase.from("organizations").select("name").eq("id", target).maybeSingle();
  const name = (o as { name: string | null } | null)?.name || "its own account";
  return <OpenInOwnAccount orgId={target} orgName={name} fromName={org.name ?? "this account"} />;
}
