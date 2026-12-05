"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/safe-next";
import {
  AuthShell,
  AUTH_BUTTON_CLASS,
  AUTH_INPUT_CLASS,
} from "@/components/auth-shell";
import { GoogleSignIn } from "@/components/google-sign-in";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // S800: where Google returns to, the same ?next= as the password login.
  const [googleNext, setGoogleNext] = useState("/dashboard");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads ?next= from the address bar after mount so server and browser HTML match
    setGoogleNext(safeNextPath(new URLSearchParams(window.location.search).get("next")));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }
    // S716: go back to the page an emailed link pointed at (?next=), with its
    // #anchor (e.g. #renew-ads), or the dashboard home.
    const params = new URLSearchParams(window.location.search);
    const next = safeNextPath(params.get("next"));
    const hash = next.includes("#") ? "" : window.location.hash;
    router.push(`${next}${hash}`);
    router.refresh();
  }

  return (
    <AuthShell
      eyebrow="Welcome back"
      title="Log in to Vacantless"
      subtitle="Log back in to manage your rentals, inquiries, and viewings."
      footer={
        <>
          No account?{" "}
          <Link href="/signup" className="font-semibold text-brand">
            Start free
          </Link>
        </>
      }
    >
      <GoogleSignIn next={googleNext} label="Log in with Google" />
      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        <div>
          <label
            htmlFor="login-email"
            className="mb-1 block text-sm font-medium text-gray-700"
          >
            Email
          </label>
          <input
            id="login-email"
            type="email"
            required
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={AUTH_INPUT_CLASS}
          />
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="login-password"
              className="block text-sm font-medium text-gray-700"
            >
              Password
            </label>
            <Link
              href="/forgot-password"
              className="text-sm font-medium text-brand hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <input
            id="login-password"
            type="password"
            required
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={AUTH_INPUT_CLASS}
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={loading} className={AUTH_BUTTON_CLASS}>
          {loading ? "Logging in…" : "Log in"}
        </button>
      </form>
    </AuthShell>
  );
}
