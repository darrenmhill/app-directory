import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse, type AuthenticationResponseJSON, type RegistrationResponseJSON } from "@simplewebauthn/server";
import { SITE } from "../apps";
import { prisma } from "../prisma";
import { giveTicket, takeTicket } from "./ticket";

/** The one address passkeys are for. Never from the request, which could name another. ADMIN_ORIGIN is for a copy on a developer's machine. */
const site = () => new URL(process.env.ADMIN_ORIGIN || SITE);
const list = async () => (await prisma.adminPasskey.findMany()).map(({ id, transports }) => ({ id, transports }));

export async function startAdding(userName: string) {
  const options = await generateRegistrationOptions({
    rpName: "Inzite admin", rpID: site().hostname, userName, userID: Buffer.from("inzite-admin"),
    excludeCredentials: await list(), authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  });
  await giveTicket("passkey-add", options.challenge);
  return options;
}

export async function finishAdding(name: string, response: unknown): Promise<boolean> {
  const expectedChallenge = await takeTicket("passkey-add");
  if (!expectedChallenge) return false;
  try {
    const { verified, registrationInfo } = await verifyRegistrationResponse({ response: response as RegistrationResponseJSON, expectedChallenge, expectedOrigin: site().origin, expectedRPID: site().hostname, requireUserVerification: true });
    if (!verified || !registrationInfo) return false;
    const { id, publicKey, counter, transports = [] } = registrationInfo.credential;
    await prisma.adminPasskey.create({ data: { id, name, publicKey: new Uint8Array(publicKey), counter, transports } });
    return true;
  } catch (err) {
    console.warn("[SECURITY] A passkey wasn't added:", err instanceof Error ? err.message : err);
    return false;
  }
}

export async function askForPasskey() {
  const options = await generateAuthenticationOptions({ rpID: site().hostname, allowCredentials: await list(), userVerification: "required" });
  await giveTicket("passkey-in", options.challenge);
  return options;
}

/** Whether it is a good answer to the question last asked of this browser. */
export async function checkPasskey(response: unknown): Promise<boolean> {
  const expectedChallenge = await takeTicket("passkey-in");
  const id = (response as { id?: unknown } | null)?.id;
  if (!expectedChallenge || typeof id !== "string") return false;
  const known = await prisma.adminPasskey.findUnique({ where: { id } });
  if (!known) return false;
  try {
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON, expectedChallenge, expectedOrigin: site().origin, expectedRPID: site().hostname, requireUserVerification: true,
      credential: { id, publicKey: new Uint8Array(known.publicKey), counter: Number(known.counter) },
    });
    if (!verified) return false;
    await prisma.adminPasskey.updateMany({ where: { id }, data: { counter: authenticationInfo.newCounter, lastUsedAt: new Date() } });
    return true;
  } catch (err) {
    console.warn("[SECURITY] A passkey was refused:", err instanceof Error ? err.message : err);
    return false;
  }
}
