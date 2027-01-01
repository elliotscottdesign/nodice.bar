"use client";

// Reply to a customer's note on a golf booking or a pool (bar_reservations)
// booking. The email is sent server-side by the booking-reply edge function
// (Resend, from info@nodice.bar); the browser only passes the typed message
// with the signed-in admin's anon key as bearer, like the other admin calls.

const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ??
  "https://rntcujcpsozvuxvmlejv.supabase.co";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export type BookingReplySource = "bookings" | "bar_reservations";

export async function sendBookingReply(
  source: BookingReplySource,
  id: string,
  body: string,
  subject?: string,
): Promise<{ ok: true; emailed_to: string }> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/booking-reply`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ source, id, body, subject }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error((data.error as string) || `Request failed (${res.status})`);
  }
  return data as { ok: true; emailed_to: string };
}
