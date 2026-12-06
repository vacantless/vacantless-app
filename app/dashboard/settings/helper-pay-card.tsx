import { updateHelperPaySettings } from "./helper-pay-actions";
import { PAY_SMS_QUIET_LABEL, type PaySettings } from "@/lib/helper-pay";

// S869g: the account switch for approval-gated Pay. Server component; render
// it on Settings (Posting tab) under the per-site spend limits.
// Props come from the settings page: loadPaySettings(admin, org.id), the
// teammates from eligibleApprovers(), and whether the viewer is the owner.
export function HelperPayCard(props: {
  settings: PaySettings;
  teammates: { userId: string; email: string }[];
  isOwner: boolean;
  alertMobile: string | null;
  saved?: string | null;
}) {
  const { settings: s, isOwner } = props;
  return (
    <section id="helper-pay" className="rounded-xl border border-gray-200 p-4">
      <h3 className="text-base font-semibold">Helper may pay approved site fees</h3>
      <p className="mt-1 text-sm text-gray-700">
        Off unless you turn it on. When the helper reaches a site&apos;s Pay step, it asks an approver first. It pays only the exact amount approved, once. It uses the card already saved on that site. It never types a card and never buys an extra. Your limit per ad and per month still apply.
      </p>
      {props.saved === "saved" ? <p className="mt-2 text-sm text-green-800">Saved.</p> : null}
      {props.saved && props.saved !== "saved" ? <p className="mt-2 text-sm text-amber-800">Only the account owner can change this.</p> : null}
      <form action={updateHelperPaySettings} className="mt-3 space-y-4">
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="enabled" value="1" defaultChecked={s.enabled} disabled={!isOwner} className="mt-1 h-5 w-5" />
          <span>Let the helper pay site fees that an approver approved</span>
        </label>

        <fieldset>
          <legend className="text-sm font-medium">Who may approve</legend>
          <p className="text-sm text-gray-700">Account owners always can. Tick teammates who may approve too.</p>
          {props.teammates.length === 0 ? <p className="mt-1 text-sm text-gray-600">No teammates to add yet.</p> : null}
          {props.teammates.map((t) => (
            <label key={t.userId} className="mt-2 flex items-center gap-3 text-sm">
              <input type="checkbox" name="approver" value={t.userId} defaultChecked={s.approverUserIds.includes(t.userId)} disabled={!isOwner} className="h-5 w-5" />
              <span>{t.email}</span>
            </label>
          ))}
        </fieldset>

        <fieldset>
          <legend className="text-sm font-medium">How approvers are asked</legend>
          <label className="mt-2 flex items-center gap-3 text-sm">
            <input type="checkbox" name="notify_email" value="1" defaultChecked={s.notifyEmail} disabled={!isOwner} className="h-5 w-5" />
            <span>Email</span>
          </label>
          <label className="mt-2 flex items-center gap-3 text-sm">
            <input type="checkbox" name="notify_push" value="1" defaultChecked={s.notifyPush} disabled={!isOwner} className="h-5 w-5" />
            <span>Phone alert, on devices with alerts turned on in My settings</span>
          </label>
          <label className="mt-2 flex items-center gap-3 text-sm">
            <input type="checkbox" name="notify_sms" value="1" defaultChecked={s.notifySms} disabled={!isOwner} className="h-5 w-5" />
            <span>
              Text to {props.alertMobile ? props.alertMobile : "your alert mobile. None is saved yet"}. Approving happens on the linked page after sign-in, never by replying.
            </span>
          </label>
          <label className="mt-2 flex items-center gap-3 text-sm">
            <input type="checkbox" name="sms_quiet_hours" value="1" defaultChecked={s.smsQuietHours} disabled={!isOwner} className="h-5 w-5" />
            <span>{PAY_SMS_QUIET_LABEL}. Email and the phone alert still go at any hour.</span>
          </label>
        </fieldset>

        {isOwner ? (
          <button className="min-h-11 rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white">Save</button>
        ) : (
          <p className="text-sm text-gray-600">Only the account owner can change this.</p>
        )}
      </form>
    </section>
  );
}
