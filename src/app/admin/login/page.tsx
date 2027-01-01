"use client";

import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Turnstile, { type TurnstileHandle } from "@/components/turnstile";

const field = "w-full px-4 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent text-primary";
const main = "w-full py-3 bg-accent text-white rounded-lg font-medium hover:bg-accent-hover disabled:opacity-50 transition-colors";
const plain = "w-full py-3 border border-gray-300 text-primary rounded-lg font-medium hover:bg-gray-50 disabled:opacity-50 transition-colors";

async function post<T>(path: string, body: object): Promise<T> {
  const answer = await fetch(`/api/admin/login${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await answer.json().catch(() => ({}));
  if (!answer.ok) throw Object.assign(new Error(data.error || "That didn’t work. Please try again."), { siteKey: data.siteKey });
  return data;
}

export default function AdminLoginPage() {
  const [step, setStep] = useState<"password" | "code">("password");
  const [hasPasskey, setHasPasskey] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Set once the server asks for the bot check
  const [siteKey, setSiteKey] = useState<string>();
  const turnstile = useRef<TurnstileHandle>(null);
  const router = useRouter();

  useEffect(() => {
    fetch("/api/admin/login/passkey").then((r) => r.json()).then((d) => setHasPasskey(d.isOffered === true)).catch(() => {});
  }, []);

  async function run(work: () => Promise<unknown>) {
    setLoading(true);
    setError("");
    try {
      await work();
    } catch (err) {
      const asked = (err as { siteKey?: unknown }).siteKey;
      if (typeof asked === "string") setSiteKey(asked);
      turnstile.current?.reset();
      // What the browser says when its own window is closed isn't meant for people
      setError(err instanceof Error && err.name === "Error" ? err.message : "The passkey wasn’t used. Please try again.");
    }
    setLoading(false);
  }

  const enter = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget), value = (name: string) => String(form.get(name) ?? "");
    void run(async () => {
      if (step === "code") {
        await post("/code", { code: value("code") });
      } else if ((await post<{ step?: string }>("", { username: value("username"), password: value("password"), turnstileToken: turnstile.current?.getToken() })).step === "code") {
        return setStep("code");
      }
      router.push("/admin");
    });
  };
  const usePasskey = () =>
    run(async () => {
      const { options } = await post<{ options: PublicKeyCredentialRequestOptionsJSON }>("/passkey", {});
      await post("/passkey", { response: await startAuthentication({ optionsJSON: options }) });
      router.push("/admin");
    });

  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="w-full max-w-sm mx-4 p-6 md:p-8 bg-white rounded-xl shadow-md">
        <div className="flex justify-center mb-6">
          <img src="/logo.svg" alt="Inzite" className="h-8" />
        </div>
        <h1 className="text-xl font-bold text-primary mb-6 text-center">Admin Login</h1>
        <form key={step} onSubmit={enter} className="space-y-4">
          {step === "password" ? (
            <>
              <input type="text" name="username" aria-label="Username" placeholder="Username" autoComplete="username" required className={field} autoFocus />
              <input type="password" name="password" aria-label="Password" placeholder="Password" autoComplete="current-password" required className={field} />
            </>
          ) : (
            <>
              <p id="code-help" className="text-sm text-gray-600">Enter the code from your authenticator app, or one of your recovery codes.</p>
              <input type="text" name="code" aria-label="Code" aria-describedby="code-help" placeholder="Code" autoComplete="one-time-code" required maxLength={40} className={field} autoFocus />
            </>
          )}
          {step === "password" && siteKey && <Turnstile ref={turnstile} siteKey={siteKey} onError={() => setError("The bot check couldn’t load. Reload the page.")} />}
          {error && <p role="alert" className="text-sm text-coral">{error}</p>}
          <button type="submit" disabled={loading} className={main}>{loading ? "Signing in..." : step === "code" ? "Continue" : "Sign in"}</button>
          {step === "password" && hasPasskey && <button type="button" disabled={loading} onClick={usePasskey} className={plain}>Sign in with a passkey</button>}
          {step === "code" && <button type="button" disabled={loading} onClick={() => { setError(""); setStep("password"); }} className={plain}>Start again</button>}
        </form>
      </div>
    </div>
  );
}
