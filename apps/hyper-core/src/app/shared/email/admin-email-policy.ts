export function adminEmailAllowed(email: string, environment?: string) {
  if (!['staging', 'production'].includes(environment ?? '')) return true;
  const normalized = email.trim().toLowerCase();
  return normalized === 'sebinalb@gmail.com' || /^[^\s@]+@hyperlane\.ca$/.test(normalized);
}
