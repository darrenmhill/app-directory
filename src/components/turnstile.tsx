"use client";

import Script from "next/script";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

interface TurnstileApi {
  render(container: HTMLElement, options: Record<string, unknown>): string;
  getResponse(widgetId: string): string | undefined;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

export interface TurnstileHandle {
  /** The current token, or undefined while the check is still running. */
  getToken(): string | undefined;
  /** Runs the check again. Each token works once. */
  reset(): void;
}

const getApi = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile;

/** Cloudflare's check that the visitor is a person. Usually needs no action. */
export default function Turnstile({
  siteKey,
  onError,
  ref,
}: {
  siteKey: string;
  onError: () => void;
  ref: Ref<TurnstileHandle>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);

  useImperativeHandle(ref, () => ({
    getToken: () => (widget.current ? getApi()?.getResponse(widget.current) : undefined),
    reset: () => {
      if (widget.current) getApi()?.reset(widget.current);
    },
  }));

  function render() {
    if (!container.current || widget.current) return;
    widget.current =
      getApi()?.render(container.current, {
        sitekey: siteKey,
        theme: "light",
        size: "flexible",
        "error-callback": onError,
      }) ?? null;
  }

  useEffect(
    () => () => {
      if (widget.current) getApi()?.remove(widget.current);
      widget.current = null;
    },
    []
  );

  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        // A second check on the same page is only told by onLoad that the script has arrived
        onLoad={render}
        onReady={render}
        onError={onError}
      />
      <div ref={container} className="min-h-[65px]" />
    </>
  );
}
