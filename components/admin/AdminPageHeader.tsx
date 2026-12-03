"use client";

import { useInfoMode } from "@/components/admin/InfoMode";

export default function AdminPageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  // The page description is blurb — it shows only when the ⓘ (top-right) is on.
  const { on } = useInfoMode();
  return (
    <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="font-display text-3xl">{title}</h1>
        {description && on && (
          <p className="mt-1 max-w-2xl text-sm text-cream/65">{description}</p>
        )}
      </div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}
