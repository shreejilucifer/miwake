export function sessionValid(session: Session | null, now: number) {
  if (!session) return false;
  return session.expiresAt > now && !session.revoked;
}
