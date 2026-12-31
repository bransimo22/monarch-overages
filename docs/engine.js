/* Overage engine: Timesheets parser, mapping, OT allocation, billing math. No DOM. */
(function (G) {
  const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const norm = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  const tokens = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z\s-]/g, "")
      .split(/[\s-]+/)
      .filter(Boolean);
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const HOURS = ["reg", "ot", "sick", "vac", "other", "emerg"];
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length,
      n = b.length;
    if (!m || !n) return m + n;
    let prev = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    const rows = [];
    let row = [],
      cur = "",
      q = false;
    text = text.replace(/^﻿/, "");
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            cur += '"';
            i++;
          } else q = false;
        } else cur += c;
      } else if (c === '"') q = true;
      else if (c === ",") {
        row.push(cur);
        cur = "";
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cur);
        rows.push(row);
        row = [];
        cur = "";
      } else cur += c;
    }
    if (cur !== "" || row.length) {
      row.push(cur);
      rows.push(row);
    }
    return rows;
  }
  const toCSV = (rows) =>
    rows
      .map((r) =>
        r
          .map((v) => {
            v = v == null ? "" : String(v);
            return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
          })
          .join(","),
      )
      .join("\r\n");

  /* ---------- dates ---------- */
  const iso = (d) =>
    d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  const fromISO = (s) => new Date(s + "T00:00:00Z");
  function weekEnding(dateISO) {
    const d = fromISO(dateISO);
    d.setUTCDate(d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7));
    return iso(d);
  }
  function labelDate(label) {
    // "Wed 4th Nov 2026 - Daily Total"
    const m = /(\d{1,2})(?:st|nd|rd|th)\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/.exec(label);
    if (!m) return null;
    const mo = MONTHS.indexOf(m[2].toLowerCase());
    if (mo < 0) return null;
    return m[3] + "-" + String(mo + 1).padStart(2, "0") + "-" + String(+m[1]).padStart(2, "0");
  }
  function timeMin(t) {
    const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)/i.exec(t || "");
    if (!m) return -1;
    let h = +m[1] % 12;
    if (/pm/i.test(m[4])) h += 12;
    return h * 60 + +m[2] + (+m[3] || 0) / 60;
  }
  const fmtWeek = (w) => {
    const d = fromISO(w);
    return d.getUTCMonth() + 1 + "/" + d.getUTCDate() + "/" + d.getUTCFullYear();
  };
  const monthName = (m) => {
    const [y, mo] = m.split("-");
    return (
      ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][+mo - 1] +
      " " +
      y
    );
  };

  /* ---------- Timesheets "Employee(s) Report" parser ---------- */
  function parseTimesheet(text) {
    const rows = parseCSV(text);
    if (!rows.length) throw new Error("The file is empty.");
    const head = rows[0].map((h) => h.trim().toUpperCase());
    const col = (name, dflt) => {
      const i = head.indexOf(name);
      return i < 0 ? dflt : i;
    };
    if (head.indexOf("EMPLOYEE #") < 0 || head.indexOf("SITE NAME") < 0)
      throw new Error('This does not look like the Timesheets Employee(s) Report. Expected columns "EMPLOYEE #" and "SITE NAME".');
    const C = {
      num: col("EMPLOYEE #", 1),
      name: col("EMPLOYEE", 2),
      site: col("SITE NAME", 3),
      inT: col("LOGIN TIME", 5),
      total: col("TOTAL", 10),
      reg: col("REGULAR", 11),
      ot: col("OVERTIME1", 12),
      pto: col("PAID TIME OFF", 13),
      n1: col("LOGIN NOTES", 14),
      n2: col("LOGOUT NOTES", 15),
    };
    const num = (v) => {
      const n = parseFloat(v);
      return isFinite(n) ? n : 0;
    };
    const punches = [],
      days = [],
      weekTotals = [],
      warnings = [];
    let buf = [],
      seq = 0;
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const label = (r[0] || "").trim();
      if (!label && /^\d+$/.test((r[C.num] || "").trim())) {
        const site = (r[C.site] || "").trim();
        const notes = [r[C.n1], r[C.n2]].map((x) => (x || "").trim()).filter((x) => x && !/^break/i.test(x));
        const isPto = /^PTO\b/i.test(site);
        const p = {
          seq: seq++,
          num: r[C.num].trim(),
          name: (r[C.name] || "").replace(/\s+/g, " ").trim(),
          site: isPto ? "" : site,
          web: /web entry/i.test(r[C.inT] || ""),
          t: timeMin(r[C.inT]),
          hours: isPto ? num(r[C.pto]) : num(r[C.total]),
          note: notes.join(" | ").replace(/\s+/g, " "),
          kind: isPto ? "pto" : "work",
        };
        if (isPto)
          (p.pto = /unpaid/i.test(site) ? "other" : /sick/i.test(site) ? "sick" : /vacation/i.test(site) ? "vac" : "other"),
            (p.ptoLabel = site.replace(/^PTO\s*-\s*/i, ""));
        const cov = /\b(concierge|porter|super)\s+cover/i.exec(p.note) || /covered the (front desk)/i.exec(p.note);
        if (cov) p.cover = /front desk/i.test(cov[1]) ? "Concierge" : cov[1][0].toUpperCase() + cov[1].slice(1).toLowerCase();
        buf.push(p);
      } else if (/Daily Total/i.test(label)) {
        const d = labelDate(label);
        if (!d) {
          warnings.push("Could not read the date on row " + (i + 1) + ": " + label);
          buf = [];
          continue;
        }
        const who = buf[0] || {};
        for (const p of buf) {
          p.date = d;
          p.week = weekEnding(d);
          punches.push(p);
        }
        days.push({
          num: who.num,
          date: d,
          week: weekEnding(d),
          total: num(r[C.total]),
          reg: num(r[C.reg]),
          ot: num(r[C.ot]),
          pto: num(r[C.pto]),
        });
        buf = [];
      } else if (/Weekly Total/i.test(label)) {
        const last = punches[punches.length - 1];
        if (last)
          weekTotals.push({
            num: last.num,
            week: last.week,
            total: num(r[C.total]),
            reg: num(r[C.reg]),
            ot: num(r[C.ot]),
            pto: num(r[C.pto]),
          });
      }
    }
    if (buf.length) warnings.push(buf.length + " punch rows at the end of the file had no daily total and were skipped.");
    if (!punches.length) throw new Error("No punch rows were found in this file.");
    const dates = punches.map((p) => p.date).sort();
    return {
      punches,
      days,
      weekTotals,
      warnings,
      from: dates[0],
      to: dates[dates.length - 1],
      weeks: [...new Set(punches.map((p) => p.week))].sort(),
    };
  }

  /* ---------- lookups ---------- */
  function index(state) {
    const emp = new Map(state.employees.map((e) => [e.id, e])),
      prop = new Map(state.properties.map((p) => [p.id, p]));
    const byNum = new Map(),
      byName = new Map();
    for (const e of state.employees) {
      if (e.num) byNum.set(String(e.num), e);
      byName.set(norm(e.name), e);
      for (const a of e.aliases || []) byName.set(norm(a), e);
    }
    const ex = new Map();
    for (const x of state.rates || []) ex.set(x.empId + "|" + x.propId + "|" + (x.position || ""), x);
    return { emp, prop, byNum, byName, ex };
  }
  // values in force for a month: obj.prior = [{until: 'YYYY-MM', vals: {...}}] holds what applied up to and including that month
  function asOf(obj, month) {
    if (!obj || !obj.prior || !month) return obj;
    const h = obj.prior.filter((p) => p.until >= month).sort((a, b) => (a.until < b.until ? -1 : 1))[0];
    return h ? { ...obj, ...h.vals } : obj;
  }
  function keepPrior(obj, until, vals) {
    if (!until) return;
    const prior = (obj.prior || []).slice();
    if (!prior.some((p) => p.until === until)) prior.push({ until, vals });
    obj.prior = prior;
  }
  function rateFor(ix, empId, propId, position, month) {
    const x = ix.ex.get(empId + "|" + propId + "|" + position) || ix.ex.get(empId + "|" + propId + "|");
    if (x && x.reg != null && x.reg !== "") return { reg: +x.reg, supp: +x.supp || 0, src: "site" };
    const e = asOf(ix.emp.get(empId), month);
    if (e && e.rate != null && e.rate !== "") return { reg: +e.rate, supp: +e.supp || 0, src: "base" };
    return null;
  }
  function positionFor(state, e, propId) {
    if (e && e.sitePos && e.sitePos[propId]) return e.sitePos[propId];
    const ls = state.budgetLines.filter((b) => b.propId === propId && b.position !== "Off Hours"),
      home = e && e.homePos;
    if (home && (!ls.length || ls.some((b) => b.position === home))) return home;
    if (ls.length) return ls.slice().sort((a, b) => (+b.weekly || 0) - (+a.weekly || 0))[0].position;
    return home || "Unassigned";
  }
  function suggestEmployee(ix, state, name) {
    const t = tokens(name);
    if (t.length < 2) return null;
    const k = norm(name);
    let best = null;
    for (const e of state.employees)
      for (const nm of [e.name, ...(e.aliases || [])]) {
        const u = tokens(nm);
        if (u.length < 2) continue;
        const lastEq = t[t.length - 1] === u[u.length - 1],
          firstNear = lev(t[0], u[0]) <= 2,
          d = lev(k, norm(nm));
        if ((lastEq && firstNear) || d <= 2 || (firstNear && lev(t[t.length - 1], u[u.length - 1]) <= 1)) {
          if (!best || d < best.d) best = { e, d };
        }
      }
    return best && best.e;
  }
  const siteCore = (s) =>
    norm(
      String(s)
        .toLowerCase()
        .replace(/\b(street|st|avenue|ave|place|pl|road|rd|office)\b\.?/g, ""),
    );
  function suggestProperty(state, site) {
    const c = siteCore(site);
    if (!c) return null;
    return state.properties.find((p) => siteCore(p.name) === c) || null;
  }

  /* ---------- OT allocation ---------- */
  // segs: [{key, propId, hours, date, t, seq}], X = weekly OT hours, dailyOT: {date: hrs}
  function incurredOT(segs, X, dailyOT) {
    const out = new Map();
    const add = (k, h) => out.set(k, (out.get(k) || 0) + h);
    const order = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.t - b.t || a.seq - b.seq);
    let placed = 0;
    if (dailyOT)
      for (const d of Object.keys(dailyOT)) {
        let need = dailyOT[d];
        const day = segs
          .filter((s) => s.date === d)
          .sort(order)
          .reverse();
        for (const s of day) {
          if (need <= 1e-9) break;
          const h = Math.min(need, s.hours);
          add(s.key, h);
          need -= h;
          placed += h;
        }
      }
    if (Math.abs(placed - X) > 0.02) {
      // no usable daily split: everything past the first (worked - X) hours, in time order
      out.clear();
      let left = X;
      for (const s of segs.slice().sort(order).reverse()) {
        if (left <= 1e-9) break;
        const h = Math.min(left, s.hours);
        add(s.key, h);
        left -= h;
      }
    }
    return out;
  }
  function allocateOT(method, X, segs, assigned, dailyOT, over) {
    const res = { ot: new Map(), why: "" };
    if (X <= 0.004) return res;
    const hrs = new Map(),
      propOf = new Map();
    for (const s of segs) {
      hrs.set(s.key, (hrs.get(s.key) || 0) + s.hours);
      propOf.set(s.key, s.propId);
    }
    const total = [...hrs.values()].reduce((a, b) => a + b, 0);
    if (total <= 0) return res;
    X = Math.min(X, total);
    const inc = incurredOT(segs, X, dailyOT);
    const pro = (keys, amt) => {
      const t = keys.reduce((a, k) => a + hrs.get(k), 0);
      for (const k of keys) if (t > 0) res.ot.set(k, (res.ot.get(k) || 0) + (amt * hrs.get(k)) / t);
    };
    if (method === "blended") {
      pro([...hrs.keys()], X);
      res.why = "Blended: spread across every property by hours worked.";
      return res;
    }
    if (method === "incurred" || hrs.size === 1) {
      for (const [k, v] of inc) res.ot.set(k, v);
      res.why = hrs.size === 1 ? "" : "Where incurred: charged to the property worked after 40 hours.";
      return res;
    }
    // by hours over budget: weight = hours this employee worked at a line, up to that line's over-budget hours for the week
    const w = new Map();
    let sw = 0;
    for (const k of hrs.keys()) {
      const v = Math.min(hrs.get(k), (over && over.get(k)) || 0);
      if (v > 1e-9) {
        w.set(k, v);
        sw += v;
      }
    }
    if (sw <= 1e-9) {
      for (const [k, v] of inc) res.ot.set(k, v);
      res.why = "None of the buildings worked was over budget this week, so overtime stays where the hours past 40 were worked.";
      return res;
    }
    let left = X;
    for (const [k, v] of w) {
      const a = Math.min((X * v) / sw, hrs.get(k));
      res.ot.set(k, a);
      left -= a;
    }
    if (left > 1e-6)
      for (const [k, v] of inc) {
        const room = hrs.get(k) - (res.ot.get(k) || 0),
          a = Math.min(left, room, v);
        if (a > 0) {
          res.ot.set(k, (res.ot.get(k) || 0) + a);
          left -= a;
        }
      }
    if (left > 1e-6)
      for (const k of hrs.keys()) {
        const a = Math.min(left, hrs.get(k) - (res.ot.get(k) || 0));
        if (a > 0) {
          res.ot.set(k, (res.ot.get(k) || 0) + a);
          left -= a;
        }
      }
    res.why =
      w.size > 1
        ? "Overtime shared between " + w.size + " over-budget buildings, in proportion to the over-budget hours worked at each."
        : "Overtime charged to the one building that was over budget this week.";
    return res;
  }

  /* ---------- build an import preview ---------- */
  // mapping: {emps: {num: empId|'new'}, sites: {siteKey: propId|'new'|'skip'}}
  function buildImport(state, parsed, mapping) {
    mapping = mapping || { emps: {}, sites: {} };
    const ix = index(state);
    const people = new Map();
    for (const p of parsed.punches) {
      if (!people.has(p.num)) people.set(p.num, { num: p.num, name: p.name, punches: [] });
      people.get(p.num).punches.push(p);
    }
    const empMap = [],
      unmatchedEmps = [];
    for (const person of people.values()) {
      let e = ix.byNum.get(person.num),
        how = "Employee #";
      if (!e) {
        e = ix.byName.get(norm(person.name));
        how = "Name";
      }
      const choice = mapping.emps[person.num];
      let sug = null;
      if (!e) {
        sug = suggestEmployee(ix, state, person.name);
        if (choice && choice !== "new") {
          e = ix.emp.get(choice);
          how = "Mapped";
        }
      }
      person.emp = e || null;
      person.isNew = !e;
      person.how = e ? how : "New";
      if (!ix.byNum.get(person.num) && !ix.byName.get(norm(person.name)))
        unmatchedEmps.push({
          num: person.num,
          name: person.name,
          suggestion: sug ? sug.id : "",
          choice: choice || (sug ? sug.id : "new"),
          hours: r2(person.punches.reduce((a, p) => a + p.hours, 0)),
        });
      empMap.push(person);
    }
    // apply default choice (suggestion) for unmatched employees with no explicit choice
    for (const u of unmatchedEmps) {
      const person = people.get(u.num);
      if (!mapping.emps[u.num] && u.suggestion) {
        person.emp = ix.emp.get(u.suggestion);
        person.isNew = false;
        person.how = "Suggested";
      }
    }
    // sites
    const siteInfo = new Map();
    const siteKey = (p) => (p.site ? p.site : "~blank|" + p.num);
    for (const p of parsed.punches) {
      if (p.kind !== "work") continue;
      const k = siteKey(p);
      if (!siteInfo.has(k))
        siteInfo.set(k, {
          key: k,
          site: p.site,
          label: p.site || "(no site on the punch) " + p.name,
          hours: 0,
          people: new Set(),
          num: p.num,
        });
      const s = siteInfo.get(k);
      s.hours += p.hours;
      s.people.add(p.num);
    }
    const unmatchedSites = [];
    const topSite = (person) => {
      const h = {};
      for (const p of person.punches) if (p.kind === "work" && p.site) h[p.site] = (h[p.site] || 0) + p.hours;
      return Object.keys(h).sort((a, b) => h[b] - h[a])[0] || "";
    };
    for (const s of siteInfo.values()) {
      let pid = s.site ? state.siteAliases[norm(s.site)] : null,
        sug = null;
      if (!pid) {
        if (s.site) {
          const sp = suggestProperty(state, s.site);
          sug = sp ? sp.id : "";
        } else {
          const person = people.get(s.num);
          const ts = topSite(person);
          sug = (ts && state.siteAliases[norm(ts)]) || (person.emp && person.emp.homeProp) || "";
        }
        const choice = mapping.sites[s.key] || sug || (s.site ? "new" : "skip");
        unmatchedSites.push({
          key: s.key,
          label: s.label,
          blank: !s.site,
          hours: r2(s.hours),
          people: s.people.size,
          suggestion: sug,
          choice,
        });
        s.choice = choice;
      } else s.propId = pid;
    }
    const resolveSite = (p) => {
      const s = siteInfo.get(siteKey(p));
      if (s.propId) return s.propId;
      if (s.choice === "skip") return null;
      if (s.choice === "new") return "new:" + s.key;
      return s.choice;
    };
    // rows
    const dayOT = new Map();
    for (const d of parsed.days)
      if (d.ot > 0) {
        const k = d.num + "|" + d.week;
        if (!dayOT.has(k)) dayOT.set(k, {});
        dayOT.get(k)[d.date] = (dayOT.get(k)[d.date] || 0) + d.ot;
      }
    const wkTot = new Map();
    for (const w of parsed.weekTotals) wkTot.set(w.num + "|" + w.week, w);
    const lineHrs = new Map(),
      weekly = new Map();
    for (const b of state.budgetLines) weekly.set(b.propId + "|" + b.position, +b.weekly || 0);
    for (const person of empMap)
      for (const p of person.punches) {
        if (p.kind !== "work") continue;
        const pid = resolveSite(p);
        if (!pid) continue;
        const k = p.week + "#" + pid + "|" + (p.cover || (mapping.pos && mapping.pos[person.num]) || positionFor(state, person.emp, pid));
        lineHrs.set(k, (lineHrs.get(k) || 0) + p.hours);
      }
    const rowsByWeek = {},
      issues = [];
    let skipped = 0;
    const recon = { worked: 0, pto: 0, ot: 0, reportTotal: 0, reportOT: 0, reportPTO: 0 };
    for (const w of parsed.weekTotals) {
      recon.reportTotal += w.total;
      recon.reportOT += w.ot;
      recon.reportPTO += w.pto;
    }
    for (const person of empMap) {
      const e = person.emp,
        eId = e ? e.id : "new:" + person.num;
      const byWeek = {};
      for (const p of person.punches) (byWeek[p.week] = byWeek[p.week] || []).push(p);
      for (const week of Object.keys(byWeek)) {
        const ps = byWeek[week],
          segs = [],
          rows = new Map();
        const work = ps.filter((p) => p.kind === "work");
        const hoursBySite = {};
        for (const p of work) {
          const pid = resolveSite(p);
          if (pid) hoursBySite[pid] = (hoursBySite[pid] || 0) + p.hours;
        }
        const top = Object.keys(hoursBySite).sort((a, b) => hoursBySite[b] - hoursBySite[a])[0] || "";
        const homeProp = (e && e.homeProp) || top,
          homePos = (mapping.pos && mapping.pos[person.num]) || (e && e.homePos) || positionFor(state, e, homeProp);
        const assigned = new Set(e && e.assigned && e.assigned.length ? e.assigned : [homeProp]);
        const getRow = (propId, position) => {
          const k = propId + "|" + position;
          if (!rows.has(k))
            rows.set(k, {
              id: uid("r"),
              empId: eId,
              propId,
              position,
              reg: 0,
              ot: 0,
              sick: 0,
              vac: 0,
              other: 0,
              emerg: 0,
              src: "import",
              flags: [],
              notes: new Set(),
              days: {},
            });
          return rows.get(k);
        };
        for (const p of work) {
          const pid = resolveSite(p);
          if (!pid) {
            skipped += p.hours;
            continue;
          }
          const pos = p.cover || (mapping.pos && mapping.pos[person.num]) || positionFor(state, e, pid);
          const row = getRow(pid, pos);
          row.reg += p.hours;
          row.days[p.date] = r2((row.days[p.date] || 0) + p.hours);
          recon.worked += p.hours;
          if (p.cover) row.flags.push("Cover shift");
          if (!p.site) row.flags.push("No site on punch");
          if (p.note) row.notes.add(p.note);
          if (!assigned.has(pid)) row.flags.push("Not an assigned property");
          segs.push({ key: pid + "|" + pos, propId: pid, hours: p.hours, date: p.date, t: p.web ? -1 : p.t, seq: p.seq });
        }
        const wt = wkTot.get(person.num + "|" + week);
        const worked = segs.reduce((a, s) => a + s.hours, 0);
        let X = wt ? wt.ot : Math.max(0, worked - 40);
        X = Math.min(X, worked);
        if (e && e.salaried) X = 0;
        if (X > 0.004) {
          const over = new Map();
          for (const s of segs) over.set(s.key, Math.max(0, (lineHrs.get(week + "#" + s.key) || 0) - (weekly.get(s.key) || 0)));
          const al = allocateOT(state.settings.otMethod || "assignment", X, segs, assigned, dayOT.get(person.num + "|" + week), over);
          for (const [k, v] of al.ot) {
            const row = rows.get(k);
            if (row) {
              row.ot += v;
              row.reg -= v;
              if (al.why) row.why = al.why;
            }
          }
          recon.ot += X;
          if (new Set(segs.map((s) => s.propId)).size > 1)
            issues.push({
              kind: "ot",
              text:
                person.name +
                ": " +
                r2(X) +
                " OT hrs across " +
                new Set(segs.map((s) => s.propId)).size +
                " properties, week ending " +
                fmtWeek(week) +
                ". " +
                al.why,
            });
        }
        for (const p of ps.filter((p) => p.kind === "pto")) {
          if (!homeProp) {
            skipped += p.hours;
            issues.push({ kind: "pto", text: person.name + ": " + p.hours + " PTO hrs have no home property and were left out." });
            continue;
          }
          const row = getRow(homeProp, homePos);
          row[p.pto] += p.hours;
          recon.pto += p.hours;
          if (/unpaid/i.test(p.ptoLabel)) row.notes.add("Unpaid sick " + p.hours + " hrs (not billed)");
          else if (p.pto === "other") row.notes.add(p.ptoLabel + " " + p.hours + " hrs");
        }
        for (const row of rows.values()) {
          for (const h of HOURS) row[h] = r2(row[h]);
          if (person.isNew) row.flags.push("New employee");
          row.flags = [...new Set(row.flags)];
          const n = [...row.notes].join(" | ");
          delete row.notes;
          if (n) row.note = n.slice(0, 240);
          if (!row.flags.length) delete row.flags;
          (rowsByWeek[week] = rowsByWeek[week] || []).push(row);
        }
        if (new Set(segs.map((s) => s.propId)).size >= 3)
          issues.push({
            kind: "split",
            text:
              person.name +
              " worked at " +
              new Set(segs.map((s) => s.propId)).size +
              " properties in the week ending " +
              fmtWeek(week) +
              ".",
          });
      }
    }
    for (const k of Object.keys(recon)) recon[k] = r2(recon[k]);
    recon.skipped = r2(skipped);
    recon.diff = r2(recon.reportTotal - recon.worked - recon.pto - skipped);
    for (const h of holidaysBetween(state.settings, parsed.from, parsed.to)) {
      const n = parsed.punches.filter((p) => p.kind === "work" && p.date === h.date);
      if (n.length && h.choice !== "no")
        issues.push({
          kind: h.choice ? "holiday" : "warn",
          text:
            h.name +
            " (" +
            fmtWeek(h.date) +
            "): " +
            r2(n.reduce((a, p) => a + p.hours, 0)) +
            " hrs worked. " +
            (h.choice
              ? "Billed at time and a half."
              : "Decide under Billing rules whether it is paid at time and a half. Until then it bills as an ordinary day."),
        });
    }
    const cover = parsed.punches.filter((p) => p.cover).length;
    if (cover)
      issues.push({
        kind: "cover",
        text:
          cover +
          " punches carry a cover note. Those hours are posted to the covered position (Concierge or Porter) at the same property. Check them in the ledger.",
      });
    return {
      rowsByWeek,
      unmatchedEmps,
      unmatchedSites,
      people: empMap,
      issues: issues.concat(parsed.warnings.map((t) => ({ kind: "warn", text: t }))),
      recon,
      weeks: Object.keys(rowsByWeek).sort(),
    };
  }

  function audit(state, who, action, detail) {
    const a = [{ at: new Date().toISOString(), by: who.name, role: who.role, action, detail }].concat(state.audit || []);
    return a.slice(0, 400);
  }

  function commitImport(state, parsed, built, mapping, who, fileName) {
    const s = {
      ...state,
      properties: state.properties.slice(),
      employees: state.employees.map((e) => ({ ...e })),
      siteAliases: { ...state.siteAliases },
      weeks: { ...state.weeks },
      budgetLines: state.budgetLines.slice(),
    };
    const idMap = {};
    let nP = 0,
      nE = 0;
    for (const u of built.unmatchedSites) {
      if (u.choice === "skip") continue;
      let pid = u.choice;
      if (u.choice === "new") {
        pid = uid("p");
        s.properties.push({
          id: pid,
          code: "",
          name: u.label,
          union: "",
          billSickVac: true,
          internal: false,
          active: true,
          note: "Added from Timesheets import. Set budget lines and billing terms.",
          setup: true,
        });
        nP++;
      }
      idMap["new:" + u.key] = pid;
      if (!u.blank) s.siteAliases[norm(u.label)] = pid;
    }
    const fix = (id) => idMap[id] || id;
    for (const person of built.people) {
      if (person.isNew) {
        const id = uid("e");
        idMap["new:" + person.num] = id;
        const mine = [];
        for (const w of built.weeks) for (const r of built.rowsByWeek[w]) if (r.empId === "new:" + person.num) mine.push(r);
        const h = {};
        for (const r of mine) h[fix(r.propId)] = (h[fix(r.propId)] || 0) + r.reg + r.ot;
        const top = Object.keys(h).sort((a, b) => h[b] - h[a])[0] || "";
        const hp = {};
        for (const r of mine) hp[r.position] = (hp[r.position] || 0) + r.reg + r.ot;
        const pos0 = (mapping.pos && mapping.pos[person.num]) || Object.keys(hp).sort((a, b) => hp[b] - hp[a])[0] || "";
        s.employees.push({
          id,
          num: person.num,
          name: person.name,
          aliases: [],
          homeProp: top,
          homePos: pos0,
          assigned: top ? [top] : [],
          sitePos: {},
          rate: null,
          supp: 0,
          active: true,
          review: true,
        });
        nE++;
      } else {
        const e = s.employees.find((x) => x.id === person.emp.id);
        if (!e.num) e.num = person.num;
        if (norm(e.name) !== norm(person.name) && !(e.aliases || []).some((a) => norm(a) === norm(person.name)))
          e.aliases = (e.aliases || []).concat(person.name);
      }
    }
    for (const w of built.weeks)
      s.weeks[w] = {
        rows: built.rowsByWeek[w].map((r) => ({ ...r, empId: fix(r.empId), propId: fix(r.propId) })),
        file: fileName,
        by: who.name,
        at: new Date().toISOString(),
      };
    s.audit = audit(
      state,
      who,
      "Imported timesheets",
      fileName +
        ": " +
        built.weeks.map(fmtWeek).join(", ") +
        ". " +
        built.recon.worked +
        " worked hrs, " +
        built.recon.pto +
        " PTO hrs" +
        (nE ? ", " + nE + " new employees" : "") +
        (nP ? ", " + nP + " new properties" : ""),
    );
    return s;
  }

  /* ---------- period maths ---------- */
  const monthOf = (week) => week.slice(0, 7);
  const weekLocked = (state, week) => (((state.periods || {})[monthOf(week)] || {}).status || "") === "locked";
  function withoutLockedWeeks(state, parsed) {
    const open = (x) => !weekLocked(state, x.week);
    if (parsed.weeks.every((w) => !weekLocked(state, w))) return parsed;
    return {
      ...parsed,
      punches: parsed.punches.filter(open),
      days: parsed.days.filter(open),
      weekTotals: parsed.weekTotals.filter(open),
      weeks: parsed.weeks.filter((w) => !weekLocked(state, w)),
    };
  }
  const months = (state) => [...new Set(Object.keys(state.weeks).map(monthOf))].sort();
  const weeksIn = (state, month) =>
    Object.keys(state.weeks)
      .filter((w) => monthOf(w) === month)
      .sort();
  const ADJ = {
    credit: { label: "Credit", sign: -1 },
    unbillable: { label: "Unbillable", sign: -1 },
    reclass: { label: "Re-class to claim", sign: -1 },
    prior: { label: "Prior period", sign: 1 },
    fee: { label: "Management fee override", sign: 1 },
    manual: { label: "Manual adjustment", sign: 1 },
  };

  /* ---------- holidays ---------- */
  // nth weekday of a month (n = -1 for the last one)
  const nth = (y, m, dow, n) => {
    const d = n > 0 ? new Date(Date.UTC(y, m - 1, 1)) : new Date(Date.UTC(y, m, 0));
    while (d.getUTCDay() !== dow) d.setUTCDate(d.getUTCDate() + (n > 0 ? 1 : -1));
    if (n > 0) d.setUTCDate(d.getUTCDate() + 7 * (n - 1));
    return iso(d);
  };
  const HOLIDAYS = [
    ["newyear", "New Year's Day", (y) => y + "-01-01"],
    ["mlk", "Martin Luther King Jr. Day", (y) => nth(y, 1, 1, 3)],
    ["presidents", "Presidents' Day", (y) => nth(y, 2, 1, 3)],
    ["memorial", "Memorial Day", (y) => nth(y, 5, 1, -1)],
    ["juneteenth", "Juneteenth", (y) => y + "-06-19"],
    ["july4", "Independence Day", (y) => y + "-07-04"],
    ["labor", "Labor Day", (y) => nth(y, 9, 1, 1)],
    ["columbus", "Columbus Day", (y) => nth(y, 10, 1, 2)],
    ["veterans", "Veterans Day", (y) => y + "-11-11"],
    ["thanksgiving", "Thanksgiving", (y) => nth(y, 11, 4, 4)],
    ["christmas", "Christmas Day", (y) => y + "-12-25"],
  ];
  // choice: "bill" = time and a half, "no" = ordinary day, "" = not decided yet
  function holidaysBetween(settings, from, to) {
    const out = [];
    for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++)
      for (const [key, name, date] of HOLIDAYS) out.push({ key, name, date: date(y), choice: (settings.holidays || {})[key] || "" });
    for (const h of settings.holidayDates || []) out.push({ key: h.id, name: h.name, date: h.date, choice: "bill", custom: true });
    return out.filter((h) => h.date >= from && h.date <= to).sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  const weekStart = (sat) => {
    const d = fromISO(sat);
    d.setUTCDate(d.getUTCDate() - 6);
    return iso(d);
  };
  function monthHolidays(settings, month) {
    const s = saturdays(month);
    return holidaysBetween(settings, weekStart(s[0]), s[s.length - 1]);
  }
  // a locked month keeps the billing rules it was locked with
  function settingsFor(state, month) {
    const p = (state.periods || {})[month];
    return p && p.status === "locked" && p.rules ? p.rules : state.settings;
  }
  // hours worked on a date by people paid by the hour
  function workedOn(state, date) {
    const w = weekEnding(date),
      salaried = new Set(state.employees.filter((e) => e.salaried).map((e) => e.id));
    let hours = 0;
    const people = new Set();
    for (const r of (state.weeks[w] || { rows: [] }).rows) {
      const h = (r.days || {})[date] || 0;
      if (h > 0 && !salaried.has(r.empId)) {
        hours += h;
        people.add(r.empId);
      }
    }
    return {
      loaded: !!state.weeks[w],
      daily: (state.weeks[w] || { rows: [] }).rows.some((r) => r.days),
      hours: r2(hours),
      people: people.size,
    };
  }

  function calc(state, month, week) {
    const ix = index(state),
      S = settingsFor(state, month),
      wks = week ? [week] : weeksIn(state, month),
      nW = wks.length;
    const blines = state.budgetLines.map((b) => asOf(b, month)).filter((b) => !b.missing);
    const offRate = new Map();
    for (const b of blines)
      if (b.position === "Off Hours" && b.rateMode === "flat" && b.flatRate != null) offRate.set(b.propId, +b.flatRate);
    const lines = new Map();
    const lk = (p, pos) => p + "|" + pos;
    for (const b of blines)
      lines.set(lk(b.propId, b.position), {
        key: lk(b.propId, b.position),
        line: b,
        propId: b.propId,
        position: b.position,
        weekly: +b.weekly || 0,
        budget: (+b.weekly || 0) * nW,
        actual: 0,
        ot: 0,
        rows: [],
        rateSum: 0,
        rateHrs: 0,
      });
    const rows = [];
    const holidays = wks.flatMap((w) => holidaysBetween(S, weekStart(w), w)),
      paidDays = holidays.filter((h) => h.choice === "bill"),
      holFull = S.holidayMode === "full";
    // Holiday hours an employee worked before passing 40. Hours past 40 are already overtime, so they are not raised twice.
    const holShare = new Map();
    for (const w of paidDays.length ? wks : []) {
      const dates = paidDays.map((h) => h.date).filter((d) => d <= w && d >= weekStart(w));
      if (!dates.length) continue;
      const by = new Map();
      for (const r of state.weeks[w].rows) {
        const e = by.get(r.empId) || { days: {}, ot: 0 };
        by.set(r.empId, e);
        e.ot += r.ot;
        for (const d in r.days || {}) e.days[d] = (e.days[d] || 0) + r.days[d];
      }
      for (const [id, e] of by) {
        if (e.ot <= 0.004) continue;
        const ds = Object.keys(e.days).sort();
        let left = Math.max(ds.reduce((a, d) => a + e.days[d], 0) - e.ot, 0);
        for (const d of ds) {
          const n = Math.min(e.days[d], left);
          left -= n;
          if (dates.includes(d)) holShare.set(id + "|" + d, e.days[d] ? n / e.days[d] : 0);
        }
      }
    }
    for (const w of wks)
      for (const r0 of state.weeks[w].rows) {
        const r = r0,
          em0 = ix.emp.get(r.empId),
          sal = !!(em0 && em0.salaried),
          otB = sal ? 0 : r.ot;
        const rate = rateFor(ix, r.empId, r.propId, r.position, month),
          reg = rate ? rate.reg : 0,
          both = rate ? rate.reg + rate.supp : 0,
          prop = ix.prop.get(r.propId) || {};
        const bm = S.billMult,
          otPay = otB * S.otMult * both,
          sickPay = r.sick * reg,
          vacPay = r.vac * reg,
          emPay = r.emerg * reg;
        // hours worked on a paid holiday, not counting overtime hours, which are already at time and a half
        const inWeek = paidDays.filter(
            (h, i) => h.date <= w && h.date >= weekStart(w) && paidDays.findIndex((z) => z.date === h.date) === i,
          ),
          holRaw =
            !inWeek.length || sal
              ? 0
              : r.hol != null
                ? +r.hol
                : inWeek.reduce((a, h) => {
                    const s = holShare.get(r.empId + "|" + h.date);
                    return a + ((r.days || {})[h.date] || 0) * (s == null ? 1 : s);
                  }, 0),
          holHrs = r2(Math.min(holRaw, r.reg)),
          holPay = holHrs * (holFull ? S.otMult : S.otMult - 1) * both;
        const x = {
          ...r,
          week: w,
          rate,
          missing: !rate,
          otBill: otPay * bm,
          sickBill: sickPay * bm,
          vacBill: vacPay * bm,
          holHrs,
          holBill: holPay * bm,
          emergBill: r.emerg * (offRate.has(r.propId) ? offRate.get(r.propId) : S.emergRate),
          cost: (otPay + sickPay + vacPay + emPay + holPay) * S.burden,
          regCost: r.reg * both * S.burden,
        };
        x.budgetHrs = r2(r.reg - (holFull ? holHrs : 0)) + (r.position === "Off Hours" || sal ? r.ot : 0);
        x.otBillHrs = otB;
        if (sal && r.ot) x.salaried = true;
        rows.push(x);
        const k = lk(r.propId, r.position);
        if (!lines.has(k))
          lines.set(k, {
            key: k,
            line: null,
            propId: r.propId,
            position: r.position,
            weekly: 0,
            budget: 0,
            actual: 0,
            ot: 0,
            rows: [],
            rateSum: 0,
            rateHrs: 0,
          });
        const L = lines.get(k);
        L.actual += x.budgetHrs;
        L.ot += otB;
        L.rows.push(x);
        if (rate && x.budgetHrs > 0) {
          L.rateSum += rate.reg * x.budgetHrs;
          L.rateHrs += x.budgetHrs;
        }
      }
    const props = new Map();
    for (const p of state.properties)
      props.set(p.id, {
        prop: p,
        propId: p.id,
        budget: 0,
        actual: 0,
        overHrs: 0,
        over: 0,
        otHrs: 0,
        ot: 0,
        sick: 0,
        vac: 0,
        hol: 0,
        holHrs: 0,
        emerg: 0,
        excl: 0,
        adj: 0,
        reclass: 0,
        total: 0,
        lines: [],
        rows: [],
        flags: [],
        notes: [],
        adjustments: [],
        people: new Set(),
        missing: 0,
      });
    for (const L of lines.values()) {
      const b = L.line;
      L.actual = r2(L.actual);
      L.variance = r2(L.actual - L.budget);
      L.over = Math.max(r2(L.actual - L.budget), 0);
      const mode = b ? b.rateMode : "none";
      L.rate =
        mode === "flat"
          ? b.flatRate == null || b.flatRate === ""
            ? null
            : +b.flatRate
          : mode === "employee"
            ? asOf(ix.emp.get(b.rateEmpId), month) && asOf(ix.emp.get(b.rateEmpId), month).rate != null
              ? +asOf(ix.emp.get(b.rateEmpId), month).rate
              : null
            : mode === "avg"
              ? L.rateHrs > 0
                ? L.rateSum / L.rateHrs
                : null
              : null;
      L.billable = b ? b.billable !== false : false;
      L.bill = r2(!L.billable || L.rate == null ? 0 : mode === "flat" ? L.over * L.rate : L.over * L.rate * S.burden * S.markup);
      L.flag =
        !b && L.actual > 0
          ? "No budget line"
          : L.billable && L.over > 0 && L.rate == null
            ? "Needs rate"
            : b && L.billable && L.actual > 0 && !L.weekly && L.position !== "Off Hours"
              ? "Budget is 0"
              : "";
      const P = props.get(L.propId);
      if (!P) continue;
      P.lines.push(L);
      P.budget += L.budget;
      P.actual += L.actual;
      P.overHrs += L.over;
      P.over += L.bill;
      if (L.flag) P.flags.push(L.flag + ": " + L.position);
      if (b && !L.billable && L.over > 0) P.notes.push(L.position + " overage not billable");
    }
    for (const x of rows) {
      const P = props.get(x.propId);
      if (!P) continue;
      P.rows.push(x);
      P.people.add(x.empId);
      P.otHrs += x.otBillHrs;
      P.ot += x.otBill;
      P.sick += x.sickBill;
      P.vac += x.vacBill;
      P.hol += x.holBill;
      P.holHrs += x.holHrs;
      P.emerg += x.emergBill;
      if (x.missing && (x.otBillHrs || x.sick || x.vac || x.holHrs)) P.missing++;
    }
    const per = (!week && state.periods && state.periods[month]) || { adjustments: [], invoices: {} };
    for (const a of per.adjustments || []) {
      const P = props.get(a.propId);
      if (!P) continue;
      P.adjustments.push(a);
      P.adj += +a.amount || 0;
      if (a.type === "reclass") P.reclass += -(+a.amount || 0);
    }
    const tot = {
      budget: 0,
      actual: 0,
      overHrs: 0,
      over: 0,
      otHrs: 0,
      ot: 0,
      sick: 0,
      vac: 0,
      hol: 0,
      holHrs: 0,
      emerg: 0,
      excl: 0,
      adj: 0,
      reclass: 0,
      total: 0,
    };
    const list = [];
    for (const P of props.values()) {
      for (const k of ["ot", "sick", "vac", "hol", "holHrs", "emerg", "over", "adj", "reclass"]) P[k] = r2(P[k]);
      P.variance = r2(P.actual - P.budget);
      P.gross = P.ot + P.sick + P.vac + P.hol + P.emerg + P.over;
      P.excl = P.prop.internal ? -P.gross : P.prop.billSickVac === false ? -(P.sick + P.vac) : 0;
      P.exclWhy = P.prop.internal ? "Internal - not billed" : P.prop.billSickVac === false ? "OT only - sick and vacation not billed" : "";
      P.total = r2(P.gross + P.excl + P.adj);
      P.zero = P.budget > 0 && P.actual === 0;
      if (P.missing) P.flags.push(P.missing + (P.missing === 1 ? " row" : " rows") + " with no pay rate");
      if (P.zero) P.flags.push("No hours logged");
      if (P.prop.setup) P.flags.push("New property: set budget and terms");
      P.invoice = (per.invoices || {})[P.propId] || {};
      P.active = P.budget > 0 || P.actual > 0 || P.rows.length > 0 || Math.abs(P.adj) > 0;
      for (const k of Object.keys(tot)) tot[k] += P[k] || 0;
      list.push(P);
    }
    list.sort((a, b) => a.prop.name.localeCompare(b.prop.name, undefined, { numeric: true }));
    return {
      month,
      week: week || "",
      weeks: wks,
      nW,
      props: list,
      rows,
      lines: [...lines.values()],
      tot,
      period: per,
      ix,
      rules: S,
      holidays,
    };
  }

  function exportLines(state, c) {
    const S = c.rules || state.settings,
      d = c.weeks.length ? c.weeks[c.weeks.length - 1] : "",
      memo = monthName(c.month);
    const out = [
      [
        "Invoice Date",
        "Property Code",
        "Property",
        "GL Account",
        "GL Account Name",
        "Item",
        "Description",
        "Amount",
        "Claim Code",
        "Invoice No",
        "Period",
      ],
    ];
    for (const P of c.props) {
      if (P.prop.internal) continue;
      const inv = P.invoice.no || "";
      const push = (item, desc, amt, claim) => {
        if (Math.abs(amt) >= 0.005)
          out.push([
            fmtWeek(d),
            P.prop.code || "",
            P.prop.name,
            S.glAccount,
            S.glName,
            item,
            desc,
            r2(amt).toFixed(2),
            claim || "",
            inv,
            c.month,
          ]);
      };
      push("Overtime bill-back", "Overtime " + r2(P.otHrs) + " hrs - " + memo, P.ot);
      if (P.prop.billSickVac !== false) {
        push("Sick bill-back", "Sick time - " + memo, P.sick);
        push("Vacation bill-back", "Vacation time - " + memo, P.vac);
      }
      push(
        "Holiday time and a half",
        r2(P.holHrs) +
          " hrs worked on " +
          c.holidays
            .filter((h) => h.choice === "bill")
            .map((h) => h.name)
            .join(", ") +
          " - " +
          memo,
        P.hol,
      );
      push("Emergency / off hours", "Off-hours emergency - " + memo, P.emerg);
      for (const L of P.lines)
        push(
          "Budget overage",
          L.position + " " + r2(L.over) + " hrs over budget (" + r2(L.actual) + " actual vs " + r2(L.budget) + ") - " + memo,
          L.bill,
        );
      for (const a of P.adjustments) {
        push(ADJ[a.type] ? ADJ[a.type].label : "Adjustment", a.reason || "", +a.amount, a.type === "reclass" ? "" : a.claim);
        if (a.type === "reclass")
          out.push([
            fmtWeek(d),
            P.prop.code || "",
            P.prop.name,
            "CLAIM",
            "Insurance claim receivable",
            "Re-classed to claim",
            a.reason || "",
            r2(-a.amount).toFixed(2),
            a.claim || "",
            "",
            c.month,
          ]);
      }
    }
    return out;
  }

  const saturdays = (month) => {
    const out = [],
      d = fromISO(month + "-01");
    while (iso(d).slice(0, 7) === month) {
      if (d.getUTCDay() === 6) out.push(iso(d));
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return out;
  };
  G.OM = {
    asOf,
    keepPrior,
    saturdays,
    HOLIDAYS,
    holidaysBetween,
    monthHolidays,
    workedOn,
    settingsFor,
    r2,
    norm,
    uid,
    HOURS,
    ADJ,
    parseCSV,
    toCSV,
    parseTimesheet,
    buildImport,
    commitImport,
    weekLocked,
    withoutLockedWeeks,
    allocateOT,
    calc,
    exportLines,
    index,
    rateFor,
    positionFor,
    months,
    weeksIn,
    monthOf,
    weekEnding,
    fmtWeek,
    monthName,
    audit,
    lev,
  };
})(typeof window !== "undefined" ? window : globalThis);
/* Pay-rate list import: flexible column names, matches on Employee # then name. */
(function (G) {
  const OM = G.OM;
  OM.rateListCSV = function (state) {
    const pn = new Map(state.properties.map((p) => [p.id, p.name]));
    return OM.toCSV(
      [["Employee #", "Employee", "Rate", "Supp Rate", "Position", "Home Property", "Status"]].concat(
        state.employees.map((e) => [
          e.num || "",
          e.name,
          e.rate == null ? "" : e.rate,
          e.supp || "",
          e.homePos || "",
          pn.get(e.homeProp) || "",
          e.active === false ? "Inactive" : "Active",
        ]),
      ),
    );
  };
  OM.parseRateList = function (state, text) {
    const rows = OM.parseCSV(text).filter((r) => r.some((c) => String(c).trim()));
    if (rows.length < 2) throw new Error("The file has no data rows.");
    const head = rows[0].map((h) => OM.norm(h));
    const find = (...names) => {
      for (const n of names) {
        const i = head.indexOf(n);
        if (i >= 0) return i;
      }
      return -1;
    };
    const C = {
      num: find("employee", "employeenumber", "employeeid", "empid", "id", "emp"),
      name: find("employeename", "name", "employee"),
      rate: find("rate", "regrate", "hourlyrate", "payrate", "regularrate", "basepay", "hourly"),
      supp: find("supprate", "supplemental", "supp", "supplementalrate"),
      pos: find("position", "role", "title", "homeposition"),
      home: find("homeproperty", "property", "building", "site"),
      status: find("status", "active"),
    };
    // "Employee #" and "Employee" both normalise to "employee": first is the number when a second one exists
    const emps = head.reduce((a, h, i) => (h === "employee" ? a.concat(i) : a), []);
    if (emps.length > 1) {
      C.num = emps[0];
      C.name = emps[1];
    } else if (find("employeename", "name") < 0 && emps.length === 1 && find("employeenumber", "employeeid", "empid", "id") >= 0) {
      C.num = find("employeenumber", "employeeid", "empid", "id");
      C.name = emps[0];
    }
    if (C.name < 0 && C.num < 0) throw new Error('Could not find an "Employee #" or "Employee" column.');
    if (C.rate < 0 && C.status < 0 && C.pos < 0) throw new Error('Could not find a "Rate" column.');
    const ix = OM.index(state),
      props = new Map(state.properties.map((p) => [OM.norm(p.name), p.id])),
      changes = [];
    let same = 0;
    for (const r of rows.slice(1)) {
      const g = (i) => (i >= 0 && r[i] != null ? String(r[i]).trim() : "");
      const num = C.num === C.name ? "" : g(C.num).replace(/\.0$/, ""),
        name = g(C.name).replace(/\s+/g, " ");
      if (!num && !name) continue;
      const e = (num && ix.byNum.get(num)) || (name && ix.byName.get(OM.norm(name))) || null;
      const money = (s) => {
        const n = parseFloat(String(s).replace(/[$,]/g, ""));
        return isFinite(n) ? n : null;
      };
      const after = {};
      const rate = money(g(C.rate));
      if (rate != null) after.rate = rate;
      const supp = money(g(C.supp));
      if (supp != null) after.supp = supp;
      if (g(C.pos)) after.homePos = g(C.pos);
      const hp = props.get(OM.norm(g(C.home))) || state.siteAliases[OM.norm(g(C.home))];
      if (hp) after.homeProp = hp;
      if (g(C.status)) after.active = !/^(inactive|terminated|term|no|false|0)/i.test(g(C.status));
      if (num) after.num = num;
      if (e) {
        const diff = {};
        for (const k of Object.keys(after)) if ((e[k] == null ? "" : String(e[k])) !== String(after[k])) diff[k] = after[k];
        if (Object.keys(diff).length) changes.push({ type: "update", empId: e.id, name: e.name, before: e, after: diff });
        else same++;
      } else if (name) changes.push({ type: "new", name, after: { num, name, ...after } });
    }
    return { changes, same };
  };
  OM.applyRateList = function (state, changes) {
    const employees = state.employees.map((e) => ({ ...e }));
    for (const c of changes) {
      if (c.type === "update") {
        const e = employees.find((x) => x.id === c.empId);
        Object.assign(e, c.after);
        if (e.rate != null && e.homePos) e.review = false;
      } else
        employees.push({
          id: OM.uid("e"),
          num: "",
          aliases: [],
          homeProp: "",
          homePos: "",
          assigned: c.after.homeProp ? [c.after.homeProp] : [],
          sitePos: {},
          rate: null,
          supp: 0,
          active: true,
          review: false,
          ...c.after,
        });
    }
    return { ...state, employees };
  };
})(typeof window !== "undefined" ? window : globalThis);
/* Workbook update: fills pay rates, positions, budgets and site names from a monthly overages workbook. */
(function (G) {
  const OM = G.OM,
    norm = OM.norm,
    lev = OM.lev;
  const toks = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z\s-]/g, " ")
      .split(/[\s-]+/)
      .filter((t) => t.length > 1);
  const core = (s) =>
    norm(
      String(s)
        .toLowerCase()
        .replace(/\b(street|st|avenue|ave|av|place|pl|road|rd|office)\b\.?/g, ""),
    );
  function nameMatch(a, b) {
    // fuzzy match between two people's names
    const x = toks(a),
      y = toks(b);
    if (x.length < 2 || y.length < 2) return false;
    const [s, l] = x.length <= y.length ? [x, y] : [y, x];
    if (s.every((t) => l.includes(t))) return true;
    const f = x[0] === y[0] || (x[0].length > 3 && lev(x[0], y[0]) <= 1),
      la = x[x.length - 1] === y[y.length - 1] || (x[x.length - 1].length > 3 && lev(x[x.length - 1], y[y.length - 1]) <= 1);
    return f && la && (x[0] === y[0] || x[x.length - 1] === y[y.length - 1]);
  }
  OM.applyWorkbookUpdate = function (state, U) {
    const s = {
      ...state,
      properties: state.properties.map((p) => ({ ...p })),
      employees: state.employees.map((e) => ({
        ...e,
        aliases: (e.aliases || []).slice(),
        sitePos: { ...(e.sitePos || {}) },
        assigned: (e.assigned || []).slice(),
      })),
      budgetLines: state.budgetLines.map((b) => ({ ...b })),
      siteAliases: { ...state.siteAliases },
    };
    const R = {
      filled: [],
      changed: [],
      fuzzy: [],
      added: [],
      salaried: [],
      newProps: [],
      budgetChanged: [],
      budgetKept: [],
      budgetAdded: 0,
      budgetSame: 0,
      aliases: 0,
    };
    // properties
    const propFor = (name) => {
      const k = norm(name);
      if (s.siteAliases[k]) return s.properties.find((p) => p.id === s.siteAliases[k]);
      return s.properties.find((p) => norm(p.name) === k) || s.properties.find((p) => core(p.name) === core(name));
    };
    const prop = (name) => {
      let p = propFor(name);
      if (!p) {
        p = {
          id: OM.uid("p"),
          code: "",
          name,
          union: "",
          billSickVac: true,
          internal: false,
          active: true,
          note: "Added from " + U.label + ".",
        };
        s.properties.push(p);
        R.newProps.push(name);
      }
      s.siteAliases[norm(name)] = p.id;
      return p;
    };
    for (const [spell, use] of Object.entries(U.sites || {})) {
      const p = prop(use);
      if (s.siteAliases[norm(spell)] !== p.id) {
        s.siteAliases[norm(spell)] = p.id;
        R.aliases++;
      }
    }
    // employees
    const byName = new Map();
    for (const e of s.employees) for (const n of [e.name].concat(e.aliases)) byName.set(norm(n), e);
    const taken = new Set();
    const empIdByName = {};
    for (const u of U.emps) {
      let e = null;
      for (const n of [u.name].concat(u.aliases || [])) {
        e = byName.get(norm(n));
        if (e) break;
      }
      if (!e) {
        const c = s.employees.filter(
          (x) => !taken.has(x.id) && [x.name].concat(x.aliases).some((n) => [u.name].concat(u.aliases || []).some((m) => nameMatch(n, m))),
        );
        if (c.length === 1) {
          e = c[0];
          R.fuzzy.push(u.name + " = " + e.name);
        }
      }
      if (!e) {
        e = {
          id: OM.uid("e"),
          num: "",
          name: u.name,
          aliases: [],
          homeProp: "",
          homePos: "",
          assigned: [],
          sitePos: {},
          rate: null,
          supp: 0,
          active: true,
          review: false,
        };
        s.employees.push(e);
        R.added.push(u.name);
      }
      taken.add(e.id);
      empIdByName[norm(u.name)] = e.id;
      for (const n of [u.name].concat(u.aliases || []))
        if (norm(n) !== norm(e.name) && !e.aliases.some((a) => norm(a) === norm(n))) e.aliases.push(n);
      if (u.rate != null) {
        if (e.rate == null || e.rate === "" || +e.rate !== u.rate || (+e.supp || 0) !== (u.supp || 0))
          OM.keepPrior(e, U.until, { rate: e.rate == null ? null : e.rate, supp: e.supp || 0 });
        if (e.rate == null || e.rate === "") {
          e.rate = u.rate;
          e.supp = u.supp || 0;
          if (!R.added.includes(u.name)) R.filled.push(e.name + " $" + u.rate);
        } else if (+e.rate !== u.rate || (+e.supp || 0) !== (u.supp || 0)) {
          R.changed.push(e.name + " $" + e.rate + " to $" + u.rate);
          e.rate = u.rate;
          e.supp = u.supp || 0;
        }
        e.review = false;
      }
      for (const [b, pos] of Object.entries(u.sitePos || {})) {
        const p = prop(b);
        e.sitePos[p.id] = pos;
      }
      if (u.home) {
        const p = prop(u.home[0]);
        if (!e.homeProp) e.homeProp = p.id;
        if (!e.homePos) e.homePos = u.home[1];
        if (!e.assigned.includes(p.id) && !e.assigned.length) e.assigned.push(p.id);
      }
      if (u.salaried && !e.salaried) {
        e.salaried = true;
        R.salaried.push(e.name);
      }
    }
    // budgets
    for (const b of U.budgets) {
      const p = prop(b.b);
      let L = s.budgetLines.find((x) => x.propId === p.id && x.position === b.pos);
      const want = { weekly: b.weekly, billable: b.billable, note: b.note };
      if (b.mode === "flat") Object.assign(want, { rateMode: "flat", flatRate: b.flat });
      else if (b.mode === "employee" && empIdByName[norm(b.emp)])
        Object.assign(want, { rateMode: "employee", rateEmpId: empIdByName[norm(b.emp)] });
      if (!L) {
        s.budgetLines.push({
          id: OM.uid("b"),
          propId: p.id,
          position: b.pos,
          rateMode: "none",
          flatRate: null,
          rateEmpId: "",
          ...want,
          prior: U.until ? [{ until: U.until, vals: { missing: true } }] : [],
        });
        R.budgetAdded++;
        continue;
      }
      L.prior = (L.prior || []).slice();
      OM.keepPrior(L, U.until, {
        weekly: L.weekly,
        rateMode: L.rateMode,
        flatRate: L.flatRate,
        rateEmpId: L.rateEmpId,
        billable: L.billable,
        note: L.note,
      });
      if (!b.weekly && (+L.weekly || 0) > 0) {
        delete want.weekly;
        R.budgetKept.push(p.name + " " + b.pos + ": kept " + L.weekly + " hrs/wk (workbook has 0)");
      } else if ((+L.weekly || 0) !== b.weekly)
        R.budgetChanged.push(p.name + " " + b.pos + ": " + (+L.weekly || 0) + " to " + b.weekly + " hrs/wk");
      else R.budgetSame++;
      Object.assign(L, want);
    }
    for (const n of U.otOnly || []) {
      const p = propFor(n);
      if (p) p.billSickVac = false;
    }
    for (const n of U.internal || []) {
      const p = propFor(n);
      if (p) p.internal = true;
    }
    s.applied = (state.applied || []).concat(U.id);
    return { state: s, report: R };
  };
})(typeof window !== "undefined" ? window : globalThis);
