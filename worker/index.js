// Cloudflare Worker: the calculator API, storing history in D1 (cloud SQLite)
//
// Routes (same as the old local server, so the React app needs no changes):
//   GET  /api/calculations?limit=20   list saved calculations, newest first
//   POST /api/calculations            save { "expression": "...", "result": "..." }

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === '/') {
      return json({
        message: 'Calculator API is running.',
        endpoints: {
          'GET /api/calculations?limit=20': 'list saved calculations, newest first',
          'POST /api/calculations': 'save one calculation: { "expression": "...", "result": "..." }',
        },
      })
    }

    if (url.pathname === '/api/calculations' && request.method === 'POST') {
      let body
      try {
        body = await request.json()
      } catch {
        return json({ error: 'Body must be valid JSON' }, 400)
      }

      const { expression, result } = body ?? {}
      if (typeof expression !== 'string' || typeof result !== 'string') {
        return json({ error: 'expression and result must be strings' }, 400)
      }

      const info = await env.DB.prepare(
        'INSERT INTO calculations (expression, result) VALUES (?, ?)'
      )
        .bind(expression, result)
        .run()

      return json({ id: info.meta.last_row_id }, 201)
    }

    if (url.pathname === '/api/calculations' && request.method === 'GET') {
      const limit = Math.min(Number(url.searchParams.get('limit')) || 20, 100)

      const { results } = await env.DB.prepare(
        'SELECT id, expression, result, created_at FROM calculations ORDER BY id DESC LIMIT ?'
      )
        .bind(limit)
        .all()

      return json(results)
    }

    return json({ error: 'Not found' }, 404)
  },
}
