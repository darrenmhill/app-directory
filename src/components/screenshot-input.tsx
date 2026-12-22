"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { pasteAction, prepareImage } from "@/lib/image-upload";

interface ScreenshotState {
  hasScreenshot: boolean;
  screenshotManual: boolean;
}

interface ScreenshotInputProps extends ScreenshotState {
  projectId: string;
  projectName: string;
  /** The saved screenshot URL. While there is one, it decides the image. */
  screenshotUrl: string | null;
  onChange: (state: ScreenshotState) => void;
}

function findImage(data: DataTransfer | null): File | undefined {
  return Array.from(data?.files ?? []).find((f) => f.type.startsWith("image/"));
}

function isTextField(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    target.matches("textarea, input:not([type=file], [type=checkbox])")
  );
}

export default function ScreenshotInput({
  projectId,
  projectName,
  screenshotUrl,
  hasScreenshot,
  screenshotManual,
  onChange,
}: ScreenshotInputProps) {
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(() => Date.now());

  const endpoint = `/api/admin/projects/${projectId}/screenshot`;
  const locked = !!screenshotUrl;

  async function send(init: () => Promise<RequestInit>, next: ScreenshotState) {
    if (busy) {
      setNotice("Still saving. Add that image again when it's finished.");
      return;
    }
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const res = await fetch(endpoint, await init());
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          res.status === 401
            ? "Your session has expired. Log in again."
            : body?.error || "Something went wrong. Try again."
        );
      }
      setVersion(Date.now());
      onChange(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function upload(file: File) {
    return send(
      async () => {
        const body = new FormData();
        body.append("screenshot", await prepareImage(file), "screenshot");
        return { method: "POST", body };
      },
      { hasScreenshot: true, screenshotManual: true }
    );
  }

  function remove() {
    return send(async () => ({ method: "DELETE" }), {
      hasScreenshot: false,
      screenshotManual: false,
    });
  }

  const onPaste = useEffectEvent((e: ClipboardEvent) => {
    if (locked) return;
    const image = findImage(e.clipboardData);
    const action = pasteAction({
      hasImage: !!image,
      hasText: !!e.clipboardData?.types.includes("text/plain"),
      inField: isTextField(e.target),
    });
    if (action === "ignore") return;
    e.preventDefault();
    if (image) upload(image);
    else setError("There's no image on the clipboard.");
  });

  // Files dropped anywhere are handled here. Otherwise the browser would open
  // the file in place of the page and lose any unsaved edits.
  const onDrag = useEffectEvent((e: DragEvent) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    if (e.type === "dragover") {
      if (!locked && !busy) setDragging(true);
    } else if (e.type === "drop") {
      setDragging(false);
      if (locked) return;
      const image = findImage(e.dataTransfer);
      if (image) upload(image);
      else setError("That file isn't an image. Use PNG, JPEG or WebP.");
    } else if (!e.relatedTarget) {
      setDragging(false); // Left the window
    }
  });

  useEffect(() => {
    const paste = (e: ClipboardEvent) => onPaste(e);
    const drag = (e: DragEvent) => onDrag(e);
    document.addEventListener("paste", paste);
    window.addEventListener("dragover", drag);
    window.addEventListener("dragleave", drag);
    window.addEventListener("drop", drag);
    return () => {
      document.removeEventListener("paste", paste);
      window.removeEventListener("dragover", drag);
      window.removeEventListener("dragleave", drag);
      window.removeEventListener("drop", drag);
    };
  }, []);

  return (
    <div>
      <h2 className="block text-sm font-medium text-gray-700 mb-2">Screenshot</h2>

      {hasScreenshot && (
        <div className="mb-3">
          <img
            src={`/api/screenshots/${projectId}?v=${version}`}
            alt={`${projectName} screenshot`}
            draggable={false} // Dropping it back on the page would re-upload it
            className="w-full max-w-md rounded-lg border border-gray-200"
          />
          <div className="mt-2 flex items-center gap-3 text-sm">
            <span className="text-gray-500">
              {screenshotManual ? "Added by you" : "Captured automatically"}
            </span>
            <button
              type="button"
              onClick={remove}
              disabled={busy}
              className="text-red-600 hover:text-red-800 disabled:opacity-50"
            >
              Remove screenshot
            </button>
          </div>
        </div>
      )}

      {locked ? (
        <p className="text-sm text-gray-500">
          {screenshotManual
            ? "Your image stays until a capture from the Screenshot URL succeeds. To keep your image, clear that URL and save."
            : "This screenshot comes from the Screenshot URL. To use your own image, clear that URL and save."}
        </p>
      ) : (
        <label
          className={`block w-full max-w-md px-4 py-6 text-center text-sm border-2 border-dashed rounded-lg transition-colors focus-within:ring-2 focus-within:ring-blue-500 ${
            dragging ? "border-blue-500 bg-blue-50" : "border-gray-300 hover:border-gray-400"
          } ${busy ? "opacity-50" : "cursor-pointer"}`}
        >
          <span className="text-gray-700">
            {busy ? "Saving..." : "Paste an image, drop one here, or "}
            {!busy && <span className="text-blue-600 font-medium">choose a file</span>}
          </span>
          <input
            type="file"
            accept="image/*"
            disabled={busy}
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) upload(file);
            }}
          />
        </label>
      )}

      <p role="alert" className="mt-2 text-sm text-red-600">
        {error || notice}
      </p>
    </div>
  );
}
