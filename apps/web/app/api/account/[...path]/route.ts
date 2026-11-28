import { proxyToBackend } from '@/lib/backend-proxy'

type RouteContext = { params: Promise<{ path: string[] }> }

export async function GET(req: Request, context: RouteContext) {
  const { path } = await context.params
  return proxyToBackend(req, `account/${path.join('/')}`)
}

export async function POST(req: Request, context: RouteContext) {
  const { path } = await context.params
  return proxyToBackend(req, `account/${path.join('/')}`)
}

export async function PATCH(req: Request, context: RouteContext) {
  const { path } = await context.params
  return proxyToBackend(req, `account/${path.join('/')}`)
}

export async function DELETE(req: Request, context: RouteContext) {
  const { path } = await context.params
  return proxyToBackend(req, `account/${path.join('/')}`)
}
