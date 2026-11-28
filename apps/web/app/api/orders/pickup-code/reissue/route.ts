import { proxyToBackend } from '@/lib/backend-proxy'

export async function POST(req: Request) {
  return proxyToBackend(req, 'orders/pickup-code/reissue')
}
