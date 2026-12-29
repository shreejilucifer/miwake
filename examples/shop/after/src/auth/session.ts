export function sessionValid(session: Session | null, now: number) {
  // Session must exist and not be expired
  const live = !!session && session.expiresAt > now;
  return live;
}
