export function OrderPage({ order, user }: Props) {
  const busy = useBusy();
  return (
    <section className="p-6">
      <h1>Order details</h1>
      {(order.status === 'paid' || order.status === 'shipped') && <CancelButton id="cancel" onClick={() => cancel(order.id)} disabled={busy} />}
      {user.isStaff && <RefundPanel order={order} />}
    </section>
  );
}
