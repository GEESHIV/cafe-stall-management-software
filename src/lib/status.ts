import type { ItemStatus, OrderStatus } from "@/types";
import type { BadgeColor } from "@/components/ui";

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  pending: "Pending",
  accepted: "Accepted",
  preparing: "Preparing",
  ready: "Ready",
  served: "Served",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const ORDER_STATUS_COLOR: Record<OrderStatus, BadgeColor> = {
  pending: "amber",
  accepted: "blue",
  preparing: "blue",
  ready: "green",
  served: "green",
  completed: "stone",
  cancelled: "red",
};

export const ITEM_STATUS_LABEL: Record<ItemStatus, string> = {
  pending: "Pending",
  accepted: "Accepted",
  preparing: "Preparing",
  ready: "Ready",
  served: "Served",
};

