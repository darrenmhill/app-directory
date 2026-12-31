# Keys by one-time link, lost-key requests and licence notices — design

Date: 31 Dec 2026. Approved by the owner (option 2). Extends `2026-12-31-stripe-payments-design.md`; where they differ, this document wins.

## Intent

- A licence key is **never** sent by email. Emails carry a one-time link to a page that shows the key once.
- A customer who lost a key can ask for a new one. The new key **revokes the old one** at once.
- The customer gets an email notice when a key is revoked, restored or reissued — never with the key, only its last 5 characters.

## Rules

1. **Delivery link** (purchase; admin "Send key again" on payments; admin "New key" on licences): the key is made, stored encrypted in a `KeyLink`, and the email links to `<appUrl>/key/<token>`. Valid 72 hours.
2. **Lost-key link**: `<appUrl>/support` has "I lost my key": the visitor enters an email address. The answer is always the same: "If a licence uses this address, we have sent it a link." For each licence with that email that is not revoked and not expired, the email lists the app, the key's last 5 characters and its own link. Valid 1 hour.
3. **The link page** never acts on GET (mail scanners open links). It shows what the link is for and one button: "Show my key" (delivery) or "Make my new key" (lost). The button posts (Server Action). Then:
   - delivery: the key is decrypted, shown once, and the encrypted key is deleted;
   - lost: a new key is made (`replaceKey`), all the licence's activations are deleted, the key is shown once, and the "reissued" notice is sent.
   - Used, expired or unknown link: "This link has already been used or has expired." with a link to the lost-key form.
   - Revoked licence: no key is shown.
4. **Reissue** anywhere (lost-key, admin New key, Send key again) deletes all activations, so the new key can be used on the customer's Macs and a lost Mac loses its place. The admin no longer sees the new key; the customer gets a delivery link.
5. **Notices** (plain text, last 5 key characters only):
   - revoked — admin Revoke, full refund, admin Cancel now: "Your <app> key ending in ABCDE has been stopped and no longer works. If you did not expect this, reply to this email."
   - restored — admin Restore: "Your <app> key ending in ABCDE works again."
   - reissued: "A new key was made for your <app> licence. Your old key ending in ABCDE no longer works."
   Each notice is logged (sent, or failed with the error); a failed notice never blocks the action.
6. A Mac with the old key can work offline up to `OFFLINE_DAYS` (14) before it learns of the revocation. Unchanged, stated to the owner.

## Security

- Token: 32 random bytes, base64url. Only its SHA-256 is stored.
- Key at rest: AES-256-GCM with `KEY_LINK_SECRET` (32 bytes, base64), random 12-byte IV, the link ID as additional data. Deleted on first view. Without `KEY_LINK_SECRET` the app is not on sale (buy page as "not on sale yet"), and a delivery fails with a recorded error.
- Use is atomic: one `updateMany` where `usedAt` is null and `expiresAt` is in the future; only a count of 1 continues.
- Page: `Cache-Control: no-store`, `robots: noindex`, `Referrer-Policy: no-referrer`.
- Lost-key requests: 3 per hour per email address and 3 per hour per visitor; Turnstile when configured (as the contact form); the same answer whether or not the address has a licence; JSON body through `readJson`.

## Not included

- Manual licences made in the admin panel still show the key to the admin once (no email); unchanged.
- No notices for renewals or Macs; none to the admin.
