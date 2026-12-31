/** For the admin pages: back to the login when the session is over. */
export async function adminFetch<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const answer = await fetch(url, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  if (answer.status === 401) window.location.assign("/admin/login");
  const data = await answer.json().catch(() => ({}));
  if (!answer.ok) throw new Error(data.error ?? "That didn’t work.");
  return data as T;
}
export const day = (date: string) => new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
