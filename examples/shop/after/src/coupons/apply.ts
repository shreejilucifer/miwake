import { db } from '../services';

export async function applyCoupon(code: string, cart: Cart, user: User) {
  const coupon = await db.coupons.findByCode(code.trim().toUpperCase());
  if (!coupon) throw new NotFound('No such coupon');
  if (coupon.expiresAt < Date.now()) throw new Conflict('This coupon has expired');
  if (coupon.firstOrderOnly && user.orderCount > 0) throw new Conflict('For first orders only');

  const discount = coupon.kind === 'percent' ? cart.total * coupon.value / 100 : coupon.value;
  if (discount > cart.total) return { ...cart, total: 0 };
  await db.coupons.markUsed(coupon.id, user.id);
  return { ...cart, total: cart.total - discount };
}
