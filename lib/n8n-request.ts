// Shared n8n webhook request builder — one mechanism for Electrician + every subject.
// GET  → params go in the query string (existing n8n workflows keep working).
// POST → params go in a JSON body (question JSON no longer hits URL length limits).
// Also fixes the old subject edit bug: query join now checks for a pre-existing '?'.

export type N8nMethod = 'GET' | 'POST';

export function buildN8nRequest(
  url: string,
  params: Record<string, string>,
  method: N8nMethod
): { url: string; init: RequestInit } {
  if (method === 'POST') {
    return {
      url,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(params),
      },
    };
  }
  const qs = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return {
    url: qs ? `${url}${url.includes('?') ? '&' : '?'}${qs}` : url,
    init: { method: 'GET', headers: { Accept: 'application/json' } },
  };
}

/** Fire a webhook with timeout. Returns res.ok. */
export async function callN8nWebhook(
  url: string,
  params: Record<string, string>,
  method: N8nMethod,
  timeoutMs = 15000
): Promise<boolean> {
  const req = buildN8nRequest(url, params, method);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(req.url, { ...req.init, signal: ctrl.signal } as any);
    return res.ok;
  } finally {
    clearTimeout(t);
  }
}
