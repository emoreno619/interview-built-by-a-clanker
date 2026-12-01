import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { LoadError } from "~/components/LoadError";
import { useAuth } from "~/lib/auth";
import { ordersQuery } from "~/lib/shopperQueries";

export const Route = createFileRoute("/orders")({ component: OrdersPage });

const orderDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function OrdersPage() {
  const { user, isLoading: restoringSession, restoreFailed } = useAuth();
  const history = useQuery(ordersQuery(user?.id));

  if (restoreFailed) return null;
  if (restoringSession || history.isLoading) {
    return <p role="status" className="py-8 text-gray-600">Loading orders…</p>;
  }
  if (!user) {
    return (
      <div className="py-16 text-center">
        <h1 className="mb-3 text-2xl font-bold text-gray-900">Sign in to view your orders</h1>
        <Link to="/login" className="font-medium text-indigo-600 hover:text-indigo-700">Go to sign in</Link>
      </div>
    );
  }
  if (history.isError) {
    return <LoadError message="Couldn’t load your orders." onRetry={() => history.refetch()} />;
  }

  const orders = history.data?.orders ?? [];
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-6 text-3xl font-bold text-gray-900">Your Orders</h1>
      {orders.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center">
          <p className="mb-3 text-gray-600">You haven’t placed any orders yet.</p>
          <Link to="/" className="font-medium text-indigo-600 hover:text-indigo-700">Browse personas</Link>
        </div>
      ) : (
        <ol className="space-y-4">
          {orders.map((order) => (
            <li key={order.id} className="rounded-xl border border-gray-200 bg-white p-5">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 pb-4">
                <div>
                  <h2 className="font-semibold text-gray-900">{order.id}</h2>
                  <time dateTime={order.createdAt} className="text-sm text-gray-600">
                    {orderDate.format(new Date(order.createdAt))}
                  </time>
                </div>
                <p className="text-sm text-gray-600">
                  Total <strong className="ml-1 text-base text-gray-900">{dollars.format(order.total)}</strong>
                </p>
              </div>
              <ul className="space-y-2">
                {order.items.map((item) => (
                  <li key={item.id} className="flex flex-wrap justify-between gap-x-4 text-sm">
                    <span className="font-medium text-gray-900">{item.persona.name}</span>
                    <span className="text-gray-600">Qty {item.quantity} × {dollars.format(item.persona.price)}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
