# Lifetime licence (InziteAudio first) — design

Date: 1 Jan 2027. Status: draft, open questions below.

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

## Open questions (owner)

- Does lifetime include future major versions (2.0, 3.0), or only 1.x?
- Existing yearly subscribers: (a) buy lifetime separately with a new key; (b) upgrade the same key, the subscription ends at once with no further charges and no credit; (c) as (b) with credit for the unused part of the year.
