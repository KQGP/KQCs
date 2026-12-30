import crypto from 'crypto';

/** Short keyed fingerprint of a password (or its stored hash). It reveals nothing about the password. */
export const passwordVersion = (secret: string) => crypto.createHmac('sha256', process.env.JWT_SECRET!).update(`pv:${secret}`).digest('base64url').slice(0, 16);
