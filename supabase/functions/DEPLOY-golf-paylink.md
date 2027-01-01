# Deploying the golf "Send pay link" settlement

The website half (the new **Send pay link** button in the manual golf booking
form + the copyable link) ships automatically when this branch merges to
`main`. For it to actually create links and email them, two one-time backend
steps have to happen as well — you do these once, in your browser.

Do them in this order: **1) run the SQL, then 2) deploy the function.**

---

## 1. Run the database migration (adds two columns)

Open the SQL editor:
https://supabase.com/dashboard/project/rntcujcpsozvuxvmlejv/sql/new

Select-all → delete → paste the **entire** contents of this file, then click
**Run**:

`supabase/migrations/20270101000001_golf-paylink.sql`

It's safe to run more than once. It adds `pay_url` and `pay_link_id` to the
bookings table so the pay link can be stamped on the booking.

---

## 2. Deploy the Edge Function

In a terminal:

```
supabase functions deploy golf-paylink --project-ref rntcujcpsozvuxvmlejv
```

It reuses secrets that are **already set** (`STRIPE_SECRET_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`) — nothing new to configure.

The shared `stripe-webhook` is **not** touched, so nothing else needs
redeploying.

---

## How it works (same flow as the CRM's "send pay link")

- In the golf booking form, pick **Send pay link** and add the customer's
  email. The booking is saved as **Pending** and Stripe mints a one-off
  payment link, emailed to the customer (and copied to your clipboard).
- The booking shows as **Pending** in /admin/bookings until it's paid. When
  Stripe shows the payment, confirm the booking there. (A future webhook
  branch can auto-confirm it — the link already carries `kind=golf_paylink`
  and the booking id for that.)
- The link can only be paid once, then it stops accepting payments.
