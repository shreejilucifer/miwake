export const FREE_SHIPPING_OVER = 50;

export function shippingCost(cart: Cart, country: string) {
  if (cart.total >= FREE_SHIPPING_OVER && country === 'GB') return 0;
  return country === 'GB' ? 4.99 : 14.99;
}
