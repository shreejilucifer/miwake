import { db } from '../services';

export async function listOrders(user: User, page: number) {
  const orders = await db.orders.findMany({ where: { userId: user.id, deleted: false }, take: 20, skip: page * 20 });
  return orders;
}
export function formatTotal(o: Order) { return o.currency + ' ' + (o.total / 100).toFixed(2) }
