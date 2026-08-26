import { Badge } from "@/components/ui";
import type { OrderStatus } from "@/db/schema";
import {
  ORDER_STATUS_CLASSES,
  ORDER_STATUS_DESCRIPTIONS,
  ORDER_STATUS_LABELS,
} from "@/lib/ops/vocabulary";

export function OrderStatusBadge({
  status,
  size = "sm",
}: {
  status: OrderStatus;
  size?: "sm" | "md";
}) {
  return (
    <Badge
      size={size}
      className={ORDER_STATUS_CLASSES[status]}
      title={ORDER_STATUS_DESCRIPTIONS[status]}
      icon={null}
    >
      {ORDER_STATUS_LABELS[status]}
    </Badge>
  );
}
