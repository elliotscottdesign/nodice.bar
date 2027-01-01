# Deploying "Reply to customer" on golf + pool bookings

The website half (the **↩ Reply to customer** button under a booking's note,
on the golf bookings table and the pool list) ships automatically when this
branch merges to `main`. For the reply to actually send, deploy one function
— one step, in a terminal. **No database migration** (it only sends email).

```
supabase functions deploy booking-reply --project-ref rntcujcpsozvuxvmlejv
```

It reuses secrets that are **already set** (`RESEND_API_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`) — nothing new to configure.

---

## How it works

- A customer can leave a note/question on their booking. Under that note the
  office now sees **↩ Reply to customer** (only when the booking has a real
  email).
- Tap it, type a reply, **Send email** — the customer gets it from
  info@nodice.bar with their original note quoted underneath, and their reply
  comes back to the info@ inbox (reply-to).
- Works the same on golf bookings (`/admin/bookings`) and pool bookings
  (`/admin/bar-reservations`). It only sends the email — it doesn't change the
  booking.
