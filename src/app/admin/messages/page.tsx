"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { adminFetch } from "@/lib/admin-fetch";

interface Message {
  id: string;
  name: string;
  email: string;
  message: string;
  emailed: boolean;
  createdAt: string;
}

export default function AdminMessagesPage() {
  const router = useRouter();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [test, setTest] = useState("");

  useEffect(() => {
    fetch("/api/admin/messages")
      .then(async (res) => {
        if (res.status === 401) return router.push("/admin/login");
        if (!res.ok) throw new Error();
        const data = await res.json();
        setMessages(data.messages);
        setTotal(data.total);
      })
      .catch(() => setError("Couldn't load the messages. Reload to try again."));
  }, [router]);

  async function handleDelete({ id, name, emailed }: Message) {
    const copies = emailed
      ? "The copy in your email isn't affected."
      : "It was never emailed to you, so this is the only copy.";
    if (!window.confirm(`Delete the message from ${name}? ${copies}`)) return;
    setError("");
    const res = await fetch(`/api/admin/messages/${id}`, { method: "DELETE" }).catch(() => null);
    // 404 means it was already deleted, for example in another tab
    if (!res?.ok && res?.status !== 404) {
      setError("Couldn't delete that message. Try again.");
      return;
    }
    setMessages((prev) => prev && prev.filter((m) => m.id !== id));
    setTotal((prev) => prev - 1);
  }

  async function testEmail() {
    setTest("Sending…");
    await adminFetch<{ to: string }>("/api/admin/test-email", "POST")
      .then(({ to }) => setTest(`The mail server took it. Look for it at ${to}.`))
      .catch((e: Error) => setTest(e.message));
  }

  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Messages</h1>
      <div className="mb-6 flex flex-wrap items-center gap-3 text-sm text-gray-600">
        <button disabled={test === "Sending…"} onClick={testEmail} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">Send myself a test email</button>
        <p role="status">{test}</p>
      </div>
      <p role="alert" className="mb-4 text-sm text-red-600 empty:hidden">
        {error}
      </p>

      {!messages && !error && <p className="text-gray-500">Loading...</p>}
      {messages?.length === 0 && (
        <p className="text-gray-500">No messages yet. They&rsquo;ll appear here when someone uses the contact form. Support questions and problem reports from the apps are under Support.</p>
      )}

      <ul className="space-y-4">
        {messages?.map((m) => (
          <li key={m.id} className="bg-white rounded-xl shadow-sm p-4 md:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 className="font-medium text-gray-900 break-words min-w-0">{m.name}</h2>
              <time dateTime={m.createdAt} className="text-sm text-gray-500">
                {new Date(m.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
              </time>
            </div>
            <p className="text-sm text-gray-500 break-all">{m.email}</p>
            <p className="mt-3 text-gray-800 whitespace-pre-wrap break-words">{m.message}</p>
            <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
              <a
                href={`mailto:${encodeURIComponent(m.email).replace("%40", "@")}`}
                className="text-blue-600 hover:text-blue-800 font-medium"
              >
                Reply
              </a>
              <button
                type="button"
                onClick={() => handleDelete(m)}
                className="text-red-600 hover:text-red-800"
              >
                Delete
              </button>
              {!m.emailed && (
                <span className="text-red-700">Not emailed to you. This is the only copy.</span>
              )}
            </div>
          </li>
        ))}
      </ul>

      {messages && total > messages.length && (
        <p className="mt-4 text-sm text-gray-500">
          Showing the latest {messages.length} of {total}.
        </p>
      )}
    </div>
  );
}
