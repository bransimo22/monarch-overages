// Local stand-in for Supabase: real Postgres (PGlite) running the real schema.sql, plus just enough sign-in API.
import http from 'http'; import fs from 'fs'; import path from 'path'; import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
await db.exec(`create role anon nologin; create role authenticated nologin; create schema auth; grant usage on schema auth, public to anon, authenticated;
create table auth.users(id uuid primary key default gen_random_uuid(), email text, pw text, email_confirmed_at timestamptz, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated; alter default privileges in schema public grant execute on functions to anon, authenticated;`);
const sql = fs.readFileSync('../database/schema.sql', 'utf8'); await db.exec(sql); await db.exec(sql); // twice: must be re-runnable
for (const n of ['ctrl', 'clerk', 'clerk2', 'acct', 'stranger']) await db.query(`insert into auth.users(email,pw,email_confirmed_at) values($1,'password-123',now())`, [n + '@test.co']);
await db.query(`insert into om_members values('ctrl@test.co','Cora Controller','controller')`);
export let mode = { drop: 0, down: false };
async function rpc(uid, fn, args) {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.uid',$1,true)`, [uid || '']); await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`);
    const k = Object.keys(args); const r = await tx.query(`select public.${fn}(${k.map((n, i) => `${n} => $${i + 1}`).join(',')}) as r`, k.map((n) => (args[n] && typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n]))); return r.rows[0].r;
  });
}
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
http.createServer(async (q, s) => {
  let b = ''; for await (const c of q) b += c; const send = (c, o) => { s.writeHead(c, { 'content-type': 'application/json' }); s.end(o === undefined ? '' : JSON.stringify(o)); };
  const u = new URL(q.url, 'http://x'); const uid = ((q.headers.authorization || '').match(/^Bearer tok\.(.+)\.x$/) || [])[1];
  try {
    if (u.pathname === '/_mode') { Object.assign(mode, JSON.parse(b)); return send(200, mode); }
    if (u.pathname === '/_sql') { const r = await db.query(b); return send(200, r.rows); }
    if (u.pathname.startsWith('/auth') || u.pathname.startsWith('/rest')) {
      if (mode.down) return q.socket.destroy();
      if (u.pathname === '/auth/v1/token') { const j = JSON.parse(b); const r = await db.query(`update auth.users set last_sign_in_at=now() where email=$1 and pw=$2 returning id,email`, [j.email, j.password]); if (!r.rows[0]) return send(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }); const x = r.rows[0]; return send(200, { access_token: 'tok.' + x.id + '.x', token_type: 'bearer', expires_in: 36000, expires_at: Math.floor(Date.now() / 1000) + 36000, refresh_token: 'r', user: { id: x.id, email: x.email, aud: 'authenticated' } }); }
      if (u.pathname === '/auth/v1/logout') return send(204);
      if (u.pathname === '/auth/v1/user') { if (q.method === 'PUT') await db.query(`update auth.users set pw=$1 where id=$2`, [JSON.parse(b).password, uid]); const r = await db.query(`select id,email from auth.users where id=$1`, [uid]); return send(200, r.rows[0]); }
      if (u.pathname.startsWith('/rest/v1/rpc/')) {
        const fn = u.pathname.split('/').pop();
        try { const r = await rpc(uid, fn, JSON.parse(b || '{}')); if (fn === 'om_save' && mode.drop > 0) { mode.drop--; return q.socket.destroy(); } return send(200, r); } catch (e) { return send(400, { code: e.code, message: e.message }); }
      }
      return send(404, { code: '42P01', message: 'no' });
    }
    const f = path.join('../docs', u.pathname === '/' ? 'index.html' : u.pathname);
    if (u.pathname === '/config.js') { s.writeHead(200, { 'content-type': 'text/javascript' }); return s.end(`window.OM_CONFIG={url:"https://test.supabase.co",key:"pub"};window.react=window.React;`); }
    s.writeHead(200, { 'content-type': T[path.extname(f)] || 'text/plain' }); s.end(fs.readFileSync(f));
  } catch (e) { send(500, { message: e.message }); }
}).listen(8770, () => console.log('ready'));
