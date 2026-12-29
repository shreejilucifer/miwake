export function OrderPage({ order, user }: Props) {
  const busy = useBusy();
  return (
    <section className="p-4">
      <h1>Your order</h1>
      {order.status === 'paid' && <CancelButton id="cancel" onClick={() => cancel(order.id)} disabled={busy} />}
      {user.isStaff && <RefundPanel order={order} />}
    </section>
  );
}
