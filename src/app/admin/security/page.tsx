"use client";

import { startRegistration, type PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import { useCallback, useEffect, useRef, useState } from "react";
import { adminFetch, day } from "@/lib/admin-fetch";

interface Settings { isOn: boolean; isOverridden: boolean; hasApp: boolean; recoveryLeft: number; passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[] }
interface NewApp { secret: string; link: string; picture: string }

const box = "mt-6 rounded-xl border border-gray-200 bg-white p-5";
const field = "mt-1 w-full max-w-xs rounded-lg border border-gray-300 px-3 py-2 text-gray-900";
const main = "rounded-lg bg-accent-dark px-4 py-2 text-sm font-medium text-white disabled:opacity-50";
const small = "rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50";

export default function SecurityPage() {
  const [settings, setSettings] = useState<Settings>();
  const [newApp, setNewApp] = useState<NewApp>();
  const [codes, setCodes] = useState<string[]>();
  const [said, setSaid] = useState<{ text: string; isError: boolean }>();
  const [busy, setBusy] = useState(false);
  const password = useRef<HTMLInputElement>(null);

  const load = useCallback(() => adminFetch<Settings>("/api/admin/security").then(setSettings).catch((e: Error) => setSaid({ text: e.message, isError: true })), []);
  useEffect(() => void load(), [load]);

  const send = <T,>(action: string, extra: object = {}) => adminFetch<T>("/api/admin/security", "POST", { action, password: password.current?.value ?? "", ...extra });
  /** Every change needs the password, which is kept only in its field. */
  async function run(done: string, work: () => Promise<unknown>) {
    if (!password.current?.value) {
      password.current?.focus();
      return setSaid({ text: "Enter your password at the top first.", isError: true });
    }
    setBusy(true);
    setSaid(undefined);
    try {
      await work();
      setSaid(done ? { text: done, isError: false } : undefined);
    } catch (err) {
      const isOurs = err instanceof Error && err.name === "Error";
      setSaid({ text: isOurs ? err.message : "The passkey wasn’t made. This device may have one already, or the window was closed.", isError: true });
    }
    await load();
    setBusy(false);
  }

  const addPasskey = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, name = String(new FormData(form).get("name"));
    void run("Passkey added.", async () => {
      const { options } = await send<{ options: PublicKeyCredentialCreationOptionsJSON }>("passkey-start");
      await send("passkey-finish", { name, response: await startRegistration({ optionsJSON: options }) });
      form.reset();
    });
  };
  const finishApp = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code"));
    void run("Authenticator app added.", async () => {
      await send("app-finish", { code });
      setNewApp(undefined);
    });
  };
  const giveCodes = (action: string, done: string) => run(done, async () => setCodes((await send<{ recoveryCodes: string[] }>(action)).recoveryCodes));

  if (!settings) return <p role="status" className="text-gray-600">{said?.text ?? "Loading…"}</p>;
  const isReady = settings.hasApp || settings.passkeys.length > 0;
  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-bold text-gray-900">Security</h1>
      <p className="mt-2 text-gray-600">How you sign in to this admin area.</p>
      {settings.isOverridden && <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Two-step sign-in is switched off on the server by ADMIN_TWO_STEP. Remove that variable to use it again.</p>}

      <label className="mt-6 block text-sm font-medium text-gray-900">
        Your password, needed for every change here
        <input ref={password} type="password" autoComplete="current-password" className={`block ${field}`} />
      </label>
      <p role="status" className={`mt-2 min-h-5 text-sm ${said?.isError ? "text-red-700" : "text-green-800"}`}>{said?.text}</p>

      {codes && (
        <section className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-5">
          <h2 className="font-semibold text-gray-900">Save your recovery codes now</h2>
          <p className="mt-1 text-sm text-gray-700">Each gets you in once, after your password, if you lose your phone or passkey. They aren’t shown again. Keep them somewhere other than this computer, such as on paper.</p>
          <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-gray-900 sm:max-w-sm">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          <button className={`mt-4 ${main}`} onClick={() => setCodes(undefined)}>I’ve saved them</button>
        </section>
      )}

      <section className={box}>
        <h2 className="font-semibold text-gray-900">Two-step sign-in is {settings.isOn ? "on" : "off"}</h2>
        <p className="mt-1 text-sm text-gray-600">
          {settings.isOn
            ? `Your password also needs a code, and a passkey signs you in by itself. ${settings.recoveryLeft} recovery codes left.`
            : isReady ? "Your password is enough for now. Switching it on signs out every other browser and gives you recovery codes." : "Your password is enough for now. Add a passkey or an authenticator app below, then switch it on."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {settings.isOn ? (
            <>
              <button disabled={busy} className={small} onClick={() => giveCodes("recovery-codes", "New recovery codes made. The old ones no longer work.")}>New recovery codes</button>
              <button disabled={busy} className={small} onClick={() => run("Two-step sign-in is off.", () => send("off"))}>Switch off</button>
            </>
          ) : <button disabled={busy || !isReady} className={main} onClick={() => giveCodes("on", "Two-step sign-in is on.")}>Switch on</button>}
        </div>
      </section>

      <section className={box}>
        <h2 className="font-semibold text-gray-900">Passkeys</h2>
        <p className="mt-1 text-sm text-gray-600">Sign in with Touch ID, your phone or a security key. Nobody can trick you into typing one on a false site.</p>
        <ul className="mt-3 divide-y divide-gray-100">
          {settings.passkeys.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-gray-900">{p.name} <span className="text-sm text-gray-500">added {day(p.createdAt)}{p.lastUsedAt ? `, last used ${day(p.lastUsedAt)}` : ""}</span></span>
              <button disabled={busy} className={small} onClick={() => run("Passkey removed.", () => send("passkey-remove", { id: p.id }))}>Remove</button>
            </li>
          ))}
        </ul>
        <form onSubmit={addPasskey} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm text-gray-700">Name<input name="name" required maxLength={60} placeholder="MacBook" className={`block ${field}`} /></label>
          <button disabled={busy} className={main}>Add a passkey</button>
        </form>
      </section>

      <section className={box}>
        <h2 className="font-semibold text-gray-900">Authenticator app</h2>
        {settings.hasApp ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-gray-600">Set up. Its codes work after your password.</p>
            <button disabled={busy} className={small} onClick={() => run("Authenticator app removed.", () => send("app-remove"))}>Remove</button>
          </div>
        ) : newApp ? (
          <form onSubmit={finishApp} className="mt-3 text-sm text-gray-700">
            <p>Scan this with the app, then enter the code it shows.</p>
            <img src={newApp.picture} alt="The code to scan with your authenticator app" className="my-3 h-44 w-44" />
            <p>Can’t scan it? Enter this key: <span className="break-all font-mono text-gray-900">{newApp.secret}</span></p>
            <label className="mt-3 block">Code<input name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={10} className={`block ${field}`} /></label>
            <button disabled={busy} className={`mt-3 ${main}`}>Finish</button>
          </form>
        ) : (
          <>
            <p className="mt-1 text-sm text-gray-600">A six-digit code from an app such as Apple Passwords, 1Password or Google Authenticator.</p>
            <button disabled={busy} className={`mt-3 ${main}`} onClick={() => run("", async () => setNewApp(await send<NewApp>("app-start")))}>Set up</button>
          </>
        )}
      </section>

      <section className={box}>
        <h2 className="font-semibold text-gray-900">Other browsers</h2>
        <p className="mt-1 text-sm text-gray-600">You are signed out after 24 hours, or when your password changes. This signs out every browser but this one now.</p>
        <button disabled={busy} className={`mt-3 ${small}`} onClick={() => run("Every other browser is signed out.", () => send("sign-out-everywhere"))}>Sign out everywhere else</button>
      </section>
    </div>
  );
}
