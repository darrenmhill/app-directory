# Lifetime licence (InziteAudio first) — design

Date: 1 Jan 2027. Status: decided; to be planned after the SaaS plans work.

## Intent

Offer a one-time-payment licence with no renewal beside the yearly subscription.

## Owner decisions

- InziteAudio lifetime: **£200 including UK VAT**. The stored price is before VAT, as for the yearly price, and the same before-VAT price applies in every country: `lifetimePricePence = 16667` (£166.67). UK VAT at 20% is £33.33 (Stripe Tax rounds 3333.4 down), so the UK total is exactly £200.00; other countries pay £166.67 plus their own VAT.

## Design (proposed)

- `/admin/apps`: optional lifetime price per app, before VAT; empty = no lifetime offer.
- Buy page: a second option with the visitor's VAT-inclusive total (same Stripe Tax lookup), the same consent box and the same number of Macs.
- Checkout `mode: payment`, `metadata.app`, `metadata.kind = "lifetime"`. The webhook (`checkout.session.completed`) makes the licence once (reference = the Checkout session ID) with no renewal, and emails a key link. A full refund (`charge.refunded`) revokes it, as now.
- The licence's `expiresAt` is a fixed far date (the column is required). The pass carries `lifetime: true`; the app shows "Lifetime licence" and no end-of-licence warnings. Copies already sold ignore the field and show the far date; the licence works.
- The app still checks in every 14 days, so revoking still works.
- Terms: a lifetime section — "lifetime" means the life of the product, not the buyer; refunds as for the yearly licence.

## Owner decisions (1 Jan 2027, continued)

- A lifetime licence includes all future versions, major ones included (2.0, 3.0, …). The terms say so.
- Existing yearly subscribers upgrade the **same licence and key** to lifetime, from their support page or key email. The subscription stops at once with no further charges; the unused part of the year is **not** credited or refunded. The terms say so.

## Open questions (owner)

None.
