import { Suspense } from "react";
import DepositClient from "./DepositClient";

export const metadata = {
  title: "Your table — No Dice",
  description: "Save your card to hold your No Dice table booking.",
};

export default function DepositPage() {
  return (
    <Suspense
      fallback={
        <main className="px-6 py-24 text-center text-cream/60">Loading…</main>
      }
    >
      <DepositClient />
    </Suspense>
  );
}
