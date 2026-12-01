import { queryOptions } from "@tanstack/react-query";
import type { Cart, Order, Persona } from "@acme/shared";
import { api } from "./api";

export function cartQuery(userId?: string) {
  return queryOptions({
    queryKey: ["cart", userId],
    queryFn: () => api.get<Cart>("/cart"),
    enabled: !!userId,
  });
}

export function ordersQuery(userId?: string) {
  return queryOptions({
    queryKey: ["orders", userId],
    queryFn: () => api.get<{ orders: Order[] }>("/orders"),
    enabled: !!userId,
  });
}

export function favoritesQuery(userId?: string) {
  return queryOptions({
    queryKey: ["favorites", userId],
    queryFn: () => api.get<{ favorites: Persona[] }>("/favorites"),
    enabled: !!userId,
  });
}
