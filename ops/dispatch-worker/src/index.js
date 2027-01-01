const UA = 'agentnews-dispatch/1.0 (+https://agentnews-c5h.pages.dev)', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function dispatch(env, reason) {
  const url = `https://api.github.com/repos/${env.REPO}/actions/workflows/${env.WORKFLOW}/dispatches`;
  let last = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { method: 'POST', body: JSON.stringify({ ref: env.REF || 'main' }), headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': UA } });
      if (res.status === 204) { console.log(`[dispatch] ok (${reason}) attempt=${attempt}`); return { ok: true, status: 204, attempt }; }
      last = `${res.status} ${(await res.text()).slice(0, 200)}`; console.warn(`[dispatch] fail attempt=${attempt} ${last}`);
    } catch (e) { last = String(e); console.warn(`[dispatch] error attempt=${attempt} ${last}`); }
    if (attempt < 3) await sleep(attempt * 2000);
  }
  console.error(`[dispatch] 放弃 (${reason}) ${last}`); return { ok: false, detail: last };
}
export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(dispatch(env, `cron ${event.cron}`)); },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.searchParams.get('run') === '1') {
      if (!env.TRIGGER_KEY || url.searchParams.get('key') !== env.TRIGGER_KEY) return new Response('unauthorized\n', { status: 401 });
      const r = await dispatch(env, 'manual');
      return new Response(`${JSON.stringify(r)}\n`, { status: r.ok ? 200 : 502, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(`agentnews-dispatch ok\nrepo=${env.REPO}\nworkflow=${env.WORKFLOW}\nref=${env.REF}\ncron=每天 17:00 UTC（北京次日 01:00）\n手动触发：GET /?run=1&key=<TRIGGER_KEY>\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  },
};
