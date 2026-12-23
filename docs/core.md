# SpillCue

TypeScript core for task-aware tool result previews. Node 24.9+.
No host profile changes, no network service, no automatic publication.

- `core/index.ts` plans scoped evidence groups and exact line extracts under a UTF-8 byte budget. Shell matching recognizes test assertions, Python tracebacks, VALUE/LIMIT/NOTE records and Pester 3–6 results; 7-bit ESC or 8-bit C1 ANSI CSI/OSC sequences, CRLF and a leading BOM are ignored for matching while rendering keeps the original characters. Windows path focus accepts either slash direction and is case-insensitive. `batch` reports infeasible caps.
- `core/history.ts` keeps short per-agent focus histories. Provide trusted scope, explicit targets and revisions. Clear on task or grant invalidation.
- `storage/archive.ts` uses a SQLite index, inline bodies or external spill files, and optional cache. Use a private database directory. Treat database contents, host roots and connection configuration as trusted.
- `storage/connectors.ts` supports a supplied DSH file writer and Redis client. `docs/results.md` contains measurements and limitations.

## Run in a clean checkout

```sh
npm ci
npm run check
npm run score
node eval/stress.mjs
npm run bench
npm run build
```

The benchmark uses SQLite alone unless DSH_DIR or REDIS_SERVER is supplied. DSH_DIR points to the local installation containing node_modules. REDIS_SERVER must point to a trusted local redis-server binary. The benchmark starts it in a temporary directory over a Unix socket only and stops it on exit. For all four variants run with both variables set. Set REVERSE=1 for reversed ordering.

## Preview after building

```js
import { Archive, preview } from './dist/storage/archive.js'
const store = new Archive(':memory:') // demo only
const scope = {workspace:'demo',session:'demo',branch:'main',grant:'v1'}
const input = {
  id:'call-1', kind:'shell', status:'ok', complete:true, budget:512,
  text:'progress\n'.repeat(300)+'FAILED cart\n Expected: 2\n Received: 1',
  focus:{intent:'diagnose', target:'cart', epoch:'work', revision:'r1'}
}
try {
  const p = await preview(store, scope, input, {live:true, canRecall:()=>true})
  if (p.action === 'ready') {
    console.log(p.text)
    console.log(await store.read(scope, p.reference, {first:301,last:303}))
  }
} finally { store.close() }
```

Production callers must derive scope and access from the host each time, keep the archive available while previews are active, and implement a real authorized recall tool. Observe mode creates no archive. The CLI enables numeric audit counts. Do not expose raw locators or let model inputs set scope, intent authority, credentials or grants. Pass the host's spill writer and a trusted reader through the Spill interface. The optional Redis cache is never the authorization source. TTL enforcement is by index. Schedule sweep through host maintenance if needed. Revocation is logical, not secure erasure.
