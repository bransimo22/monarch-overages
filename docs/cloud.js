/* Shared database: sign-in, loading, saving and picking up other people's changes. No UI.
   Changes are functions (state -> state). They show at once, are saved together, and if someone else changed the same
   record first they are re-applied on top of that person's version, so neither change is lost. */
(function (G) {
  const cfg = G.OM_CONFIG || {};
  const enabled = !!(cfg.url && cfg.key && G.supabase);
  const POLL = 8000;
  const FIELDS = ["settings", "properties", "siteAliases", "budgetLines", "employees", "rates"];
  let sb = null,
    empty = null, // () => starting state
    base = null, // last state the server confirmed
    current = null, // base plus changes not saved yet
    versions = {},
    lastAudit = 0,
    pending = [], // [{fn, replace}]
    inflight = null, // a save whose answer has not arrived: repeated as is, never rebuilt
    busy = false,
    timer = null,
    run = 0,
    on = {};

  const docsOf = (s) => {
    const d = {};
    for (const f of FIELDS) d[f] = s[f];
    d.meta = { applied: s.applied || [], updateReports: s.updateReports || {} };
    for (const m of Object.keys(s.periods || {})) d["period_" + m] = s.periods[m];
    for (const w of Object.keys(s.weeks || {})) d["week_" + w] = s.weeks[w];
    return d;
  };
  const put = (s, key, data) => {
    if (key === "meta") return { ...s, ...data };
    const m = /^(period|week)_(.+)$/.exec(key);
    if (!m) return { ...s, [key]: data };
    const field = m[1] === "week" ? "weeks" : "periods",
      map = { ...s[field] };
    if (data === undefined) delete map[m[2]];
    else map[m[2]] = data;
    return { ...s, [field]: map };
  };
  const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const clean = (e) => String((e && e.message) || e || "").replace(/^OM:\s*/, "");
  // refused by our rules, as opposed to a connection problem worth retrying
  const refused = (e) => !!e && (/^OM/.test(e.message || "") || /^(22|23|42|P0)/.test(e.code || ""));

  async function rpc(name, args) {
    const { data, error } = await sb.rpc(name, args || {});
    if (error) throw error;
    return data;
  }
  function rebuild() {
    let s = base;
    const kept = [];
    for (const p of pending) {
      try {
        s = p.fn(s) || s;
        kept.push(p);
      } catch (e) {
        on.notice("One of your changes could not be applied because someone else removed what it changed.");
      }
    }
    pending = kept;
    current = s;
    on.state(current);
  }
  function absorb(r) {
    let s = base,
      changed = false;
    for (const d of r.docs) {
      s = put(s, d.key, d.data);
      versions[d.key] = d.version;
      changed = true;
    }
    for (const k of r.gone) {
      s = put(s, k, undefined);
      delete versions[k];
      changed = true;
    }
    if (r.audit.length) {
      lastAudit = r.audit[0].id;
      s = { ...s, audit: r.audit.concat((s.audit || []).filter((a) => a.id)).slice(0, 400) };
      changed = true;
    }
    base = s;
    on.me(r.me);
    return changed;
  }
  async function pull() {
    const mine = run,
      r = await rpc("om_pull", { p_known: versions, p_audit: lastAudit });
    if (mine !== run) return;
    if (absorb(r)) rebuild();
  }
  function prepare() {
    const was = docsOf(base),
      now = docsOf(current),
      changes = [];
    for (const k of Object.keys(now)) if (!same(was[k], now[k])) changes.push({ key: k, version: versions[k] || 0, data: now[k] });
    for (const k of Object.keys(was)) if (!(k in now) && versions[k]) changes.push({ key: k, version: versions[k], data: null });
    const known = new Set(base.audit || []);
    const audit = (current.audit || [])
      .filter((a) => !a.id && !known.has(a))
      .reverse()
      .map((a) => ({ action: a.action, detail: a.detail }));
    return {
      args: { p_id: crypto.randomUUID(), p_changes: changes, p_audit: audit, p_replace: pending.some((p) => p.replace) },
      target: current,
      count: pending.length,
    };
  }
  async function flush() {
    if (busy || !base) return;
    busy = true;
    const mine = run;
    clearTimeout(timer);
    let wait = POLL;
    try {
      while (pending.length && mine === run) {
        on.status("saving");
        if (!inflight) inflight = prepare();
        const job = inflight;
        if (!job.args.p_changes.length && !job.args.p_audit.length) {
          pending.splice(0, job.count);
          inflight = null;
          continue;
        }
        let r;
        try {
          r = await rpc("om_save", job.args);
        } catch (e) {
          if (mine !== run) return;
          if (!refused(e)) throw e;
          inflight = null;
          pending = [];
          await pull();
          rebuild();
          on.refused(clean(e));
          continue;
        }
        if (mine !== run) return;
        inflight = null;
        if (r.ok) {
          for (const k of Object.keys(r.versions)) {
            if (r.versions[k] == null) delete versions[k];
            else versions[k] = r.versions[k];
          }
          base = job.target;
          pending.splice(0, job.count);
        } else await pull(); // someone else saved first: take theirs, then try again with ours on top
      }
      await pull();
      if (mine === run) on.status("saved");
    } catch (e) {
      if (mine !== run) return;
      if (/OM_NOT_MEMBER/.test((e && e.message) || "")) return on.signedOut("not-member");
      on.status("error", pending.length ? "not saved yet, trying again" : "no connection, trying again");
      wait = 4000;
    } finally {
      if (mine === run) {
        busy = false;
        timer = setTimeout(flush, G.document && document.hidden && !pending.length ? POLL * 8 : wait);
      }
    }
  }
  function stop() {
    run++;
    clearTimeout(timer);
    base = current = inflight = null;
    versions = {};
    lastAudit = 0;
    pending = [];
    busy = false;
  }

  G.Cloud = {
    enabled,
    async init(onAuth) {
      sb = G.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
      sb.auth.onAuthStateChange((event) => event === "SIGNED_OUT" && onAuth(false));
      const { data } = await sb.auth.getSession();
      return !!(data && data.session);
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error(/invalid login/i.test(error.message) ? "That email and password do not match." : error.message);
    },
    async signOut() {
      stop();
      await sb.auth.signOut({ scope: "local" });
    },
    async changePassword(password) {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw new Error(error.message);
    },
    // resolves once the data is loaded; handlers = {state, status, me, notice, refused, signedOut}
    async start(handlers, starter) {
      stop();
      on = handlers;
      empty = starter;
      const mine = run;
      base = current = empty();
      try {
        const r = await rpc("om_pull", { p_known: {}, p_audit: 0 });
        if (mine !== run) return;
        absorb(r);
        rebuild();
        on.status("saved");
        timer = setTimeout(flush, POLL);
      } catch (e) {
        base = null;
        throw new Error(/OM_NOT_MEMBER/.test((e && e.message) || "") ? "OM_NOT_MEMBER" : clean(e));
      }
    },
    stop,
    apply(fn, opts) {
      if (!base) return;
      const next = fn(current);
      if (!next || next === current) return;
      current = next;
      pending.push({ fn, replace: !!(opts && opts.replace) });
      on.state(current);
      on.status("saving");
      setTimeout(flush, 0);
    },
    refresh: () => flush(),
    unsaved: () => pending.length > 0,
    team: () => rpc("om_team").catch((e) => Promise.reject(new Error(clean(e)))),
    teamSet: (email, name, role) =>
      rpc("om_team_set", { p_email: email, p_name: name, p_role: role }).catch((e) => Promise.reject(new Error(clean(e)))),
    teamRemove: (email) => rpc("om_team_remove", { p_email: email }).catch((e) => Promise.reject(new Error(clean(e)))),
  };
})(window);
