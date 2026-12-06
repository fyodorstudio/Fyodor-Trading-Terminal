const apiRoot = '/api/v1'

export class BridgeRequestError extends Error {
  readonly status: number
  readonly code: string

  constructor(
    message: string,
    status: number,
    code: string,
  ) {
    super(message)
    this.status = status
    this.code = code
  }
}

type BridgeRequestOptions = { headers?: Record<string, string>; body?: string }

export async function bridgeResponse(path: string, signal?: AbortSignal, accept = 'application/json', method: 'GET' | 'POST' = 'GET', options?: BridgeRequestOptions): Promise<Response> {
  const response = await fetch(`${apiRoot}${path}`, {
    method,
    headers: { Accept: accept, ...options?.headers },
    body: options?.body,
    signal,
  })
  if (!response.ok) {
    let code = 'bridge-request-failed'
    let message = `Bridge returned HTTP ${response.status}`
    try {
      const body = await response.json() as { detail?: { code?: string; message?: string } }
      code = body.detail?.code ?? code
      message = body.detail?.message ?? message
    } catch {
      // Preserve the HTTP fallback when the process failed before producing JSON.
    }
    throw new BridgeRequestError(message, response.status, code)
  }
  return response
}

export async function bridgeRequest<T>(path: string, signal?: AbortSignal, method: 'GET' | 'POST' = 'GET', options?: BridgeRequestOptions): Promise<T> {
  return (await bridgeResponse(path, signal, 'application/json', method, options)).json() as Promise<T>
}
