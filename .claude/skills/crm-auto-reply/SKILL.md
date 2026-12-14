---
name: crm-auto-reply
description: >
  Draft ready-to-send replies for inbound No Dice CRM enquiries by pulling the
  real answer from the venue's own systems (till tabs/receipts, bookings,
  vouchers, FAQs) before writing a word. Use when triaging new enquiries
  ("do the enquiries"), or when building/extending the automatic on-arrival
  auto-draft pipeline. Every reply is left as a DRAFT in both the CRM and Gmail
  — nothing is ever sent automatically.
---

# CRM auto-reply

The goal (founder, 14 Dec 2026): when an easy enquiry lands — a **receipt / till
query**, a **prize voucher**, a **booking question**, or a **basic FAQ** — the
CRM should pull the real information from our own systems and leave a
**ready-to-send draft** waiting. The human reads it and hits send. Nothing goes
out on its own.

Chosen shape: **Automatic on arrival** · draft lands in **both** the CRM
(pre-filled reply box) **and** Gmail (a real draft in the thread, ready to send).

## The iron rule

**Draft, never send.** Create a Gmail *draft* (and store the draft on the CRM
enquiry). Never send, and never auto-reply. Low confidence or anything money-,
refund-, complaint- or bespoke-event-shaped → leave NO draft and flag for a
human. A wrong auto-sent email to a customer is far worse than no draft.

## Pipeline (per new inbound enquiry)

1. **Classify** the latest inbound customer message into one of:
   `receipt` · `voucher` · `booking` · `faq` · `other`.
   Only the first four get a draft. `other` → skip (human handles).
2. **Gather the real answer** from our systems (never invent figures) — see each
   category below.
3. **Draft** a short, warm reply in the No Dice voice (Hackney / London Fields;
   see the house rules). Put the facts in; keep it human.
4. **Leave it as a draft in both places** — Gmail draft in the thread +
   `enquiries.draft_*` on the row. Confidence < high → mark "needs review".

## Data access

- DB: Supabase `rntcujcpsozvuxvmlejv`. Server automation uses the service_role
  key from an edge function; ad-hoc triage uses the Management API query endpoint
  (token in keychain `Supabase CLI` / `supabase`).
- Inbound mail + Gmail drafts: the Apps Script scanner on **elliot@nodice.bar**
  (runs every 5 min, already has Gmail access) is where "automatic on arrival"
  and the Gmail-draft half live. Customer mail arrives to **info@nodice.bar**
  (delivered into that inbox); replies send from **info@nodice.bar**.

---

## Category: `receipt` (till query) — DETERMINISTIC, no LLM needed

Customer asks to (re)send a receipt / itemised bill / "what did we spend".
This is the Morgan Clement case (9 Dec, £984) and needs no guessing.

**Match the till tab** by the facts in their email (name + amount + date/time):

```sql
-- amount they quote, in pence; their visit date
select id, kind, ref, name, status, total_pence, opened_at, closed_at
from till_orders
where (opened_at::date = :date or closed_at::date = :date)
  and (total_pence = :amount_pence or name ilike '%'||:first_name||'%')
  and status = 'paid';
```

Confirm with the payment if needed (`till_payments.amount_pence`, `.method`,
`.created_at`). Then build the receipt from `till_orders.lines` (JSON array;
each line `{name, qty, price, food, pool, ...}`):

- **`price` is in POUNDS per unit, NOT pence.** Line total = `price * qty`.
  Sanity check: the line totals must sum to `total_pence/100`.
- Aggregate identical `name`s; relabel the pool line
  (`🎱 Pool - Hour · …`) to a clean "Pool table — 1 hour".
- VAT is inclusive at 20%: `vat = total/6`, `net = total − vat`.
- Header: `NO DICE · London Fields, Hackney · No Dice Hackney Ltd`, the date,
  tab name, paid time + method.

Draft: "Here's your itemised receipt for <date> — total £X, paid by card at
<time>." Attach a tidy receipt (PDF preferred; a clean monospace block in the
body also works). `scripts/` note: the receipt builder used for Morgan is in the
session scratchpad — port it into the edge function (`buildReceipt(order)`).

> Worked example (Morgan, order "Morgan PASS BUTT FISH"): 58 raw lines →
> 24 aggregated lines, net £820.00 + VAT £164.00 = **£984.00**, matched the
> quoted amount and the 23:08 card payment exactly.

---

## Category: `voucher` (prize / gift) — look up, don't mint blind

Customer chasing a prize voucher, gift voucher, or a code that won't redeem.
Sources: `vouchers`, `manager_vouchers`, `pool_vouchers`, `pingpong_vouchers`,
`voucher_redemptions`. Look up by name/email/code; report balance/validity
(vouchers valid 1 year, spend-in-full — see the voucher-system rules).
If a prize voucher was promised but not yet issued, **do not mint it in the
draft** — flag "needs a voucher issued" for a human; issuing money is not an
auto-draftable action.

---

## Category: `booking` — answer from the booking, don't re-offer

Customer asking about an existing booking (time, size, deposit, "is it
confirmed"). Match `bar_reservations` / the CRM enquiry's `linked_*`. State the
confirmed facts (date, start, length, party size, deposit status). Changes that
move money (deposits, cancellations, date moves) → draft the acknowledgement but
flag the money action for a human.

---

## Category: `faq` — answer from `faqs`, in our voice

Opening hours, address, parking, dogs, kids, accessibility, how pool works, etc.
Pull the answer from the `faqs` table (never improvise venue facts). If no
matching FAQ, it's `other` — skip.

House facts: No Dice, Arch 407, Mentmore Terrace, London Fields, Hackney,
E8 3PH. Operating company **No Dice Hackney Ltd**.

---

## Drafting voice & rules

- Warm, brief, first name, British English. Sign off as the No Dice team.
- Hackney / London Fields — never Borough (founder rule).
- Reply from / signature = info@nodice.bar; BCC elliot@nodice.bar is already on
  CRM sends.
- Never quote a figure you didn't read from a system. No prices/dates from
  memory.

## Build phases (server automation)

1. **Drafting brain** — edge function `enquiry-autodraft(enquiry_id)`:
   classify → gather → return `{category, confidence, subject, body, receipt?}`
   and store on the enquiry. (`receipt` category is deterministic; others may use
   the existing AI-draft path + the gathered context.)
2. **Auto-trigger + Gmail draft** — the elliot@nodice.bar scanner calls the brain
   for each newly-created enquiry and `GmailApp.createDraft()`s the reply in the
   thread. *(Scanner is owned by the crm-email-chain session — coordinate before
   editing `apps-script/crm-email-scanner.gs`.)*
3. **CRM surface** — new `enquiries.draft_subject / draft_body / draft_category /
   draft_confidence / draft_generated_at` columns; the CRM shows the draft in the
   reply box with a "needs review" chip when confidence isn't high; human sends
   with the existing Send client email button.
