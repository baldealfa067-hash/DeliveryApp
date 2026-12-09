import { Skeleton } from "@/components/ui/skeleton";

export const RestaurantCardSkeleton = () => (
  <div className="overflow-hidden rounded-2xl border bg-card shadow-soft" aria-hidden="true">
    <Skeleton className="aspect-[2/1] w-full rounded-none" />
    <div className="flex items-center justify-between gap-3 p-3 sm:p-4">
      <div className="flex-1 space-y-2">
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-4 w-3/4" />
      </div>
      <Skeleton className="h-10 w-24" />
    </div>
  </div>
);
