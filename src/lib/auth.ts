import { cookies } from "next/headers";
import {
  createSessionToken,
  revokeSessionToken,
  safeCompare,
  verifySessionToken,
} from "./session-token";

const COOKIE_NAME = "admin_session";
const COOKIE_MAX_AGE = 60 * 60 * 24; // 24 hours

function getSecret(): string {
  const secret = process.env.COOKIE_SECRET;
  if (!secret) throw new Error("COOKIE_SECRET environment variable is required");
  return secret;
}

export async function login(username: string, password: string): Promise<boolean> {
  const expectedUsername = process.env.ADMIN_USERNAME;
  const expectedPassword = process.env.ADMIN_PASSWORD;

  if (!expectedUsername || !expectedPassword) {
    throw new Error("ADMIN_USERNAME and ADMIN_PASSWORD environment variables are required");
  }

  // Timing-safe comparison for both username and password
  const usernameMatch = safeCompare(
    Buffer.from(username).toString("base64"),
    Buffer.from(expectedUsername).toString("base64")
  );
  const passwordMatch = safeCompare(
    Buffer.from(password).toString("base64"),
    Buffer.from(expectedPassword).toString("base64")
  );

  if (!usernameMatch || !passwordMatch) return false;

  const token = createSessionToken(getSecret(), COOKIE_MAX_AGE * 1000);
  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: COOKIE_MAX_AGE,
    path: "/",
  });
  return true;
}

export async function verifyAdmin(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return false;
  return verifySessionToken(token, getSecret());
}

export async function logout() {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (token) revokeSessionToken(token, getSecret());
  cookieStore.delete(COOKIE_NAME);
}
