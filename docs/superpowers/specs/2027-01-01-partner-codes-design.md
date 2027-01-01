# Partner codes

Partners such as podcasts get a code. A buyer who uses it pays less at first, and the partner earns a share of that first payment.

**Why:** advertising that is only paid for when it sells.

**Agreed (1 January 2027):** partners earn on the first year only, never on renewals. Starting figures: 10% off the buyer's first year, 20% of the price before VAT for the partner.

## How it works

- `/admin/partners`: add a partner with a name, the one app the code works for, a code, the buyer's discount and the partner's share; change or switch off later. A change counts for new sales only.
- The buy page takes a code, typed or in its address (`/buy?code=PODCAST10`), and shows the first price and the full one. A code that is unknown or off never turns into a full-price sale without telling the buyer.
- The share is worked out at checkout from the discounted price before VAT, in pence, and goes with the subscription as `metadata.partner` and `metadata.partnerShare`. So the buyer's country, VAT and currency don't change it. The webhook puts both on the `Payment` of a first invoice.
- A share is owed 30 days after the sale. A refund lowers it in proportion; after it was paid, the difference comes off what is owed next.
- Paying is by bank transfer. "Mark as paid" settles exactly the sum that was on the screen, or refuses if it has changed.
- `/partner/<token>`: the partner's own page, with totals by month and nothing about customers.

## Approaches

1. **Own records, paid by hand (chosen).** Uses the payments already kept. Somebody makes the transfers.
2. Stripe Connect splits each payment. No transfers, but each partner has to open and verify a Stripe account.
3. An affiliate service. Least code, a monthly fee, and customer data goes to another company.

Discounts are Stripe coupons for one payment, `first-payment-<percent>`, made once for a fixed list, as the site's restricted key can't make them.

**Not included:** remembering a code after the visitor leaves the buy page, sign-in for partners, automatic payouts.

## Payout details (added the same day)

- On their own page a partner gives an email, a country, and whether they are a person or a company, and goes on to Stripe's own form for the bank details. The site keeps only the id of their Stripe account.
- Once Stripe can pay them, the page offers no way to change that. The page's address is its only protection, and whoever has it could otherwise send the money elsewhere. The admin can let them start again.
- Payouts are still sent by hand from Stripe (Treasury, Payouts), then marked as paid here.
- The site's restricted key needs write access to recipient accounts and account links.
