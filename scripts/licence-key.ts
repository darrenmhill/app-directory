import { randomBytes } from "crypto";
import { publicKey, signingKey } from "../src/lib/licensing/pass";

// Makes the pair of keys that signs licences. Run it once, by yourself: whoever has the
// private one can make licences, and losing it means building every app again.
const secret = randomBytes(32).toString("base64");
console.log(`LICENCE_PRIVATE_KEY=${secret}`);
console.log(`Public, to build into the apps: ${publicKey(signingKey(secret))}`);
