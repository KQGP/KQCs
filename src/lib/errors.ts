/** The message safe to show a user. Database and programming errors are logged on the server, not sent out. */
export function publicError(e: unknown): string {
  const err = e as { name?: string; message?: string };
  const message = String(err?.message ?? '');
  const closed = message.match(/The books are closed up to \d{4}-\d\d-\d\d/);
  if (closed) return closed[0];
  if (String(err?.name).startsWith('Prisma') || /prisma|ConnectorError|TypeError/i.test(`${err?.name} ${message}`) || !message) {
    console.error(e);
    return 'Something went wrong. Please try again.';
  }
  return message;
}
