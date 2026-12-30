// Playwright routes intercepted requests through pipes. No port or remote DB.
import { createInterface } from 'node:readline';
import {sendTimed} from '../src/timed.js';
import worker, { sendReminders } from '../src/worker.js';
import { localDB, finishMigrations } from './local-db.mjs';
import { pathToFileURL } from 'node:url';

// Только для отдельного теста перехода из сохранённой 1.20.0.
const previous=process.argv[2];
const { db, DB } = localDB({through:previous?7:Infinity});
const env = { DB };
globalThis.fetch = () => { throw new Error('Внешняя отправка запрещена в тестах'); };
console.log = () => {};
let current=previous?(await import(pathToFileURL(previous))).default:worker;
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
function write(value) { process.stdout.write(JSON.stringify(value) + '\n'); }
for await (const line of input) {
  try {
    const m = JSON.parse(line);
    if (m.cmd==='upgrade'&&previous&&current!==worker) {
      finishMigrations(db,7);
      current=worker;
      write({ok:true});
      continue;
    }
    if (m.cmd === 'clock' || m.cmd === 'tick') {
      // Only this test process sees the fixture's clock. Never call the network transport.
      const stamp = Date.parse(m.at);
      if (!Number.isFinite(stamp)) throw new Error('Bad clock');
      Date.now = () => stamp;
      const attempts = [];
      if (m.cmd === 'tick') {
        for(const send of [sendTimed,sendReminders]) await send(env, new Date(stamp), async (sub, message) => {
          const result = m.responses?.[sub.device_id] ?? 201;
          attempts.push({ device: sub.device_id, result, message });
          if (result === 'disconnect') throw new Error('No response');
          return result;
        });
      }
      write({ attempts });
      continue;
    }
    if (m.cmd === 'expire') {
      if (m.device) db.prepare('UPDATE sessions SET expires_at=0 WHERE device_id=?').run(m.device);
      else db.exec('UPDATE sessions SET expires_at=0');
      write({ ok: true });
      continue;
    }
    if (m.cmd === 'plan') {
      const row = db.prepare('SELECT data FROM push_plans').get();
      write(row ? JSON.parse(row.data) : null);
      continue;
    }
    if (m.cmd === 'items') {
      write(db.prepare('SELECT kind,id,data,deleted,rev FROM items WHERE deleted=0 ORDER BY kind,id').all()
        .map(row => ({...row,data: JSON.parse(row.data)})));
      continue;
    }
    const url = new URL(m.url);
    if (url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/api/')) throw new Error('local only');
    const req = new Request(url, { method: m.method, headers: m.headers, body: m.data ? Buffer.from(m.data,'base64') : undefined });
    const res = await current.fetch(req,env);
    write({status:res.status,headers:Object.fromEntries(res.headers),body: Buffer.from(await res.arrayBuffer()).toString('base64')});
  } catch (e) { write({error:e.name}); }
}
db.close();
