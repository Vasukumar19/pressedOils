import { proxyToBackend } from '@/lib/backend-proxy'

type RouteContext = { params: Promise<{ path: string[] }> }

export async function POST(req: Request, context: RouteContext) {
  const { path } = await context.params
  return proxyToBackend(req, `track/${path.join('/')}`)
}
