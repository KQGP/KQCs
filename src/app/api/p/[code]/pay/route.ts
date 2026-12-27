import { NextResponse } from 'next/server';
import { currentDevice, keepDevice } from '@/lib/customer-device';
import { payRequest } from '@/lib/ledger';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request, props: { params: Promise<{ code: string }> }) {
  const params = await props.params;
  const dev = await currentDevice();
  if (!dev) return NextResponse.json({ error: 'No card is saved on this phone' }, { status: 401 });
  const { walletId } = await req.json().catch(() => ({}));
  if (!UUID.test(String(walletId))) return NextResponse.json({ error: 'Choose a coupon' }, { status: 400 });
  const { walletId: _w, guestName: _g, txId: _t, ...out } = await payRequest({ code: params.code, walletId: String(walletId), deviceId: dev.id }); // eslint-disable-line @typescript-eslint/no-unused-vars
  const res = NextResponse.json(out);
  keepDevice(res, dev.key);
  return res;
}
