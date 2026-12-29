export const FREE_SHIPPING_OVER = 40;

export function shippingCost(cart: Cart, country: string) {
  if (cart.total >= FREE_SHIPPING_OVER && (country === 'GB' || country === 'IE')) return 0;
  return country === 'GB' ? 4.99 : 14.99;
}
