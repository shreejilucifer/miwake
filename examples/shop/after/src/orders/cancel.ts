import { db, payments, mailer } from '../services';

export async function cancelOrder(orderId: string, user: User) {
  const order = await db.orders.find(orderId);
  if (!order) throw new NotFound('Order not found');
  if (order.userId !== user.id && !user.isStaff) throw new Forbidden('Not your order');
  if (!['paid', 'shipped'].includes(order.status)) throw new Conflict('Too late to cancel');

  await payments.refund(order.paymentId, order.total);
  await db.orders.update(orderId, { status: 'cancelled' });
  await mailer.send(user.email, 'order-cancelled', { orderId });
}
