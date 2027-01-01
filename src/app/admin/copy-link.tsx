"use client";

import { useState } from "react";

const small = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";

export function CopyLink({ url, children }: { url: string; children: string }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" className={small} onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true), () => window.prompt("Copy this link", url))}>{copied ? "Copied" : children}</button>;
}
