import AdminPageHeader from "@/components/admin/AdminPageHeader";
import NoShowClient from "./NoShowClient";

export const metadata = { title: "No-show deposits — No Dice Admin" };

export default function NoShowsPage() {
  return (
    <>
      <AdminPageHeader
        title="No-show deposits"
        description="Table bookings with a saved card. After a night has passed, any booking where nobody arrived shows here to charge the no-show fee. Bookings where the party arrived (or that were cancelled in time) are cleared automatically — nothing to do."
      />
      <NoShowClient />
    </>
  );
}
