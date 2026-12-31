const { useState, useEffect, useMemo, useRef, useCallback } = React;
const OM = window.OM,
  LU = window.LucideReact || {};
const Icon = ({ n, s = 14, className = "" }) => {
  const C = LU[n] || LU.Circle;
  return C ? React.createElement(C, { size: s, strokeWidth: 1.8, className: "shrink-0 " + className, "aria-hidden": "true" }) : null;
};
const money = (n) =>
  n == null || isNaN(n)
    ? ""
    : (n < 0 ? "(" : "") +
      "$" +
      Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
      (n < 0 ? ")" : "");
const moneyZ = (n) => (Math.abs(n || 0) < 0.005 ? React.createElement("span", { className: "text-mute" }, "-") : money(n));
const hrs = (n) =>
  Math.abs(n || 0) < 0.005
    ? React.createElement("span", { className: "text-mute" }, "-")
    : (+n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const POSITIONS = [
  "Super",
  "Porter",
  "Concierge",
  "Off Hours",
  "Property Manager",
  "Assistant Manager",
  "Admin",
  "Emergency Answering",
  "Cleaning",
  "Unassigned",
];
const ROLES = { clerk: "Clerk / Payroll Admin", accountant: "Property Accountant", controller: "Controller / Admin" };
const CAN = {
  import: ["clerk", "controller"],
  ledger: ["clerk", "controller"],
  staff: ["clerk", "controller"],
  billback: ["accountant", "controller"],
  master: ["controller"],
  settings: ["controller"],
};
const UNION = ["Not set", "Non-union", "Union (32BJ)", "Prevailing wage", "Union + prevailing wage"];
const clone = (x) => JSON.parse(JSON.stringify(x));
const RATE_KEYS = ["rate", "supp"],
  LINE_KEYS = ["weekly", "rateMode", "flatRate", "rateEmpId", "billable"];
const withPrior = (obj, patch, keys, until) => {
  if (!until || !keys.some((k) => k in patch)) return { ...obj, ...patch };
  const o = { ...obj };
  OM.keepPrior(o, until, Object.fromEntries(keys.map((k) => [k, obj[k] === void 0 ? null : obj[k]])));
  return { ...o, ...patch };
};
const ls = {
  get: (k, d) => {
    try {
      const v = localStorage.getItem(k);
      return v == null ? d : JSON.parse(v);
    } catch (e) {
      return d;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch (e) {}
  },
};
const docsOf = (s) => {
  const d = {
    core: {
      settings: s.settings,
      properties: s.properties,
      siteAliases: s.siteAliases,
      budgetLines: s.budgetLines,
      applied: s.applied || [],
      updateReports: s.updateReports || {},
    },
    staff: { employees: s.employees, rates: s.rates },
    periods: { periods: s.periods },
    audit: { audit: s.audit },
  };
  for (const w of Object.keys(s.weeks)) d["wk_" + w] = s.weeks[w];
  return d;
};
const fromDocs = (d) => {
  if (!d.core || !d.staff) return null;
  const s = { v: 1, ...d.core, ...d.staff, periods: (d.periods || {}).periods || {}, audit: (d.audit || {}).audit || [], weeks: {} };
  for (const k of Object.keys(d)) if (k.indexOf("wk_") === 0) s.weeks[k.slice(3)] = d[k];
  return s;
};
const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
const store = {
  db: null,
  mode: "memory",
  saved: {},
  chain: Promise.resolve(),
  async load() {
    try {
      if (window.claude && window.claude.use) {
        const db = await timeout(window.claude.use("db"), 11e3);
        if (db) {
          const snap = await timeout(db.collection("om").limit(1e3).get(), 1e4);
          this.db = db;
          this.mode = "shared";
          const d = {};
          for (const doc of snap.docs) if (doc.exists) d[doc.id] = clone(doc.data());
          const s = fromDocs(d);
          if (s) this.saved = docsOf(s);
          return s;
        }
      }
    } catch (e) {
      this.db = null;
    }
    const local = ls.get("om-state-v1", null);
    try {
      localStorage.setItem("om-probe", "1");
      this.mode = "local";
    } catch (e) {
      this.mode = "memory";
    }
    if (local && local.settings) {
      this.saved = docsOf(local);
      return local;
    }
    return null;
  },
  save(state, onStatus) {
    const now = docsOf(state),
      prev = this.saved,
      changed = Object.keys(now).filter((k) => !prev[k] || Object.keys(now[k]).some((f) => now[k][f] !== prev[k][f])),
      gone = Object.keys(prev).filter((k) => !now[k]);
    this.saved = now;
    if (!changed.length && !gone.length) return;
    if (this.mode === "local") {
      ls.set("om-state-v1", state);
      onStatus("saved");
      return;
    }
    if (this.mode !== "shared") {
      onStatus("memory");
      return;
    }
    onStatus("saving");
    const db = this.db;
    this.chain = this.chain.then(async () => {
      try {
        for (const k of changed) await db.doc("om/" + k).set(clone(now[k]));
        for (const k of gone) await db.doc("om/" + k).delete();
        onStatus("saved");
      } catch (e) {
        onStatus("error", (e && e.code) || "error");
      }
    });
  },
};
function Pill({ tone = "mute", children, title }) {
  const c = {
    over: "bg-overbg text-over",
    under: "bg-underbg text-under",
    warn: "bg-warnbg text-warn",
    accent: "bg-accentbg text-accent",
    mute: "bg-head text-mute",
  }[tone];
  return React.createElement("span", { className: "pill " + c, title }, children);
}
function Edit({ value, onCommit, num, disabled, className = "", placeholder, id, width, nullable, title }) {
  const [v, setV] = useState(null);
  const shown = v !== null ? v : value == null || value === "" || (num && !nullable && +value === 0) ? "" : String(value);
  const commit = () => {
    if (v === null) return;
    let nv = v.trim();
    if (num) {
      nv = nv === "" ? (nullable ? null : 0) : parseFloat(nv.replace(/[$,]/g, ""));
      if (nv !== null && !isFinite(nv)) {
        setV(null);
        return;
      }
    }
    if (nv !== (value == null ? (num ? (nullable ? null : 0) : "") : value)) onCommit(nv);
    setV(null);
  };
  return React.createElement("input", {
    id,
    title,
    className: "cell " + (num ? "text-right " : "") + className,
    style: width ? { width } : null,
    value: shown,
    disabled,
    placeholder,
    inputMode: num ? "decimal" : void 0,
    onChange: (e) => setV(e.target.value),
    onBlur: commit,
    onKeyDown: (e) => {
      if (e.key === "Enter") e.target.blur();
      if (e.key === "Escape") {
        setV(null);
        e.target.blur();
      }
    },
  });
}
function Sel({ value, onChange, options, disabled, className = "", id, title }) {
  return React.createElement(
    "select",
    { id, title, className: "cell " + className, value: value == null ? "" : value, disabled, onChange: (e) => onChange(e.target.value) },
    options.map((o) =>
      Array.isArray(o)
        ? React.createElement("option", { key: o[0], value: o[0] }, o[1])
        : React.createElement("option", { key: o, value: o }, o),
    ),
  );
}
function Modal({ title, onClose, children, wide, footer }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return React.createElement(
    "div",
    {
      className: "fixed inset-0 z-50 flex items-start justify-center p-6 overflow-auto",
      style: { background: "rgba(8,12,18,.55)" },
      onMouseDown: (e) => e.target === e.currentTarget && onClose(),
    },
    React.createElement(
      "div",
      {
        role: "dialog",
        "aria-label": title,
        className: "bg-panel border border-line rounded shadow-xl w-full " + (wide ? "max-w-4xl" : "max-w-lg"),
      },
      React.createElement(
        "div",
        { className: "flex items-center justify-between px-3 py-2 border-b border-line" },
        React.createElement("h2", { className: "font-disp font-semibold text-sm" }, title),
        React.createElement("button", { className: "btn", onClick: onClose, "aria-label": "Close" }, React.createElement(Icon, { n: "X" })),
      ),
      React.createElement("div", { className: "p-3" }, children),
      footer && React.createElement("div", { className: "flex justify-end gap-2 px-3 py-2 border-t border-line" }, footer),
    ),
  );
}
function Stat({ label, value, tone, sub }) {
  return React.createElement(
    "div",
    { className: "bg-panel border border-line rounded px-2.5 py-1.5 min-w-[108px]" },
    React.createElement("div", { className: "text-xxs uppercase tracking-wide text-mute font-semibold" }, label),
    React.createElement(
      "div",
      {
        className:
          "font-disp text-[17px] leading-6 font-semibold tabular-nums " +
          (tone === "over" ? "text-over" : tone === "under" ? "text-under" : ""),
      },
      value,
    ),
    sub && React.createElement("div", { className: "text-xxs text-mute" }, sub),
  );
}
function Bar({ children, right }) {
  return React.createElement(
    "div",
    { className: "flex flex-wrap items-center gap-2 mb-2" },
    React.createElement("div", { className: "flex flex-wrap items-center gap-2 flex-1 min-w-0" }, children),
    React.createElement("div", { className: "flex flex-wrap items-center gap-2" }, right),
  );
}
function Search({ value, onChange, placeholder, id }) {
  return React.createElement(
    "label",
    { className: "relative" },
    React.createElement("span", { className: "absolute left-1.5 top-1.5 text-mute" }, React.createElement(Icon, { n: "Search", s: 13 })),
    React.createElement("input", { id, className: "inp pl-6 w-52", value, onChange: (e) => onChange(e.target.value), placeholder }),
  );
}
function ReadOnly({ why }) {
  return React.createElement(Pill, { tone: "warn", title: why }, React.createElement(Icon, { n: "Lock", s: 11 }), "Read-only: ", why);
}
function Variance({ v }) {
  if (Math.abs(v) < 0.005) return React.createElement("span", { className: "text-mute" }, "0.00");
  return React.createElement("span", { className: v > 0 ? "text-over font-semibold" : "text-under" }, v > 0 ? "+" : "", v.toFixed(2));
}
const IN_CLAUDE = !!(window.claude && window.claude.use);
function blobDownload(filename, data, type) {
  try {
    const url = URL.createObjectURL(new Blob([data], { type: type || "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2e3);
    return true;
  } catch (e) {
    return false;
  }
}
async function saveFile(filename, data, fallback) {
  if (!IN_CLAUDE) {
    if (blobDownload(filename, data, /\.json$/.test(filename) ? "application/json" : null)) return;
    fallback({ filename, data });
    return;
  }
  try {
    const d = await timeout(window.claude.use("downloads"), 4e3);
    if (d) {
      await d.save({ filename, data });
      return;
    }
  } catch (e) {
    if (e && e.code === "declined") return;
  }
  fallback({ filename, data });
}
const EMPTY_STATE = () => ({
  v: 1,
  settings: {
    burden: 1.15,
    otMult: 1.5,
    billMult: 1.45,
    markup: 1.3,
    emergRate: 150,
    otMethod: "assignment",
    glAccount: "40119",
    glName: "Staffing Fee Income",
  },
  properties: [],
  siteAliases: {},
  budgetLines: [],
  employees: [],
  rates: [],
  weeks: {},
  periods: {},
  audit: [],
  applied: [],
  updateReports: {},
});
const STARTER = () => (window.OM_SEED ? clone(window.OM_SEED) : EMPTY_STATE());
const thisMonth = () => {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
};
function CopyModal({ file, onClose }) {
  const [done, setDone] = useState(false);
  return React.createElement(
    Modal,
    {
      title: file.filename,
      wide: true,
      onClose,
      footer: React.createElement(
        React.Fragment,
        null,
        React.createElement(
          "span",
          { className: "text-mute mr-auto self-center" },
          "This view cannot save files directly. Copy the text and paste it into a .csv file.",
        ),
        React.createElement(
          "button",
          {
            className: "btn-p",
            onClick: () =>
              navigator.clipboard
                .writeText(file.data)
                .then(() => setDone(true))
                .catch(() => {}),
          },
          React.createElement(Icon, { n: "Copy" }),
          done ? "Copied" : "Copy all",
        ),
      ),
    },
    React.createElement("textarea", {
      readOnly: true,
      className: "inp w-full font-mono",
      style: { height: 320, fontSize: 11 },
      value: file.data,
      onFocus: (e) => e.target.select(),
    }),
  );
}
function Dashboard({ ctx }) {
  const { state, c, names } = ctx;
  const [open, setOpen] = useState({});
  const [q, setQ] = useState("");
  const [only, setOnly] = useState("active");
  const list = c.props.filter(
    (P) =>
      (only === "all"
        ? true
        : only === "over"
          ? P.overHrs > 0
          : only === "flag"
            ? P.flags.length > 0
            : P.active || (P.prop.active !== false && P.budget > 0)) &&
      (!q || P.prop.name.toLowerCase().includes(q.toLowerCase())),
  );
  const overCount = c.props.filter((P) => P.overHrs > 0).length,
    t = c.tot;
  const open0 = c.rows.filter((r) => r.missing && (r.ot || r.sick || r.vac)).length,
    needRate = c.lines.filter((L) => L.flag === "Needs rate").length,
    noLine = c.lines.filter((L) => L.flag === "No budget line" || L.flag === "Budget is 0").length;
  if (!c.weeks.length) return React.createElement(Empty, { ctx });
  return React.createElement(
    "div",
    { className: "flex flex-col h-full min-h-0" },
    React.createElement(
      "div",
      { className: "flex flex-wrap gap-2 mb-2" },
      React.createElement(Stat, {
        label: "Budgeted hrs",
        value: t.budget.toLocaleString("en-US", { maximumFractionDigits: 1 }),
        sub: c.nW + (c.nW === 1 ? " week" : " weeks") + " loaded",
      }),
      React.createElement(Stat, {
        label: "Actual hrs",
        value: t.actual.toLocaleString("en-US", { maximumFractionDigits: 1 }),
        sub: "Regular hours",
      }),
      React.createElement(Stat, {
        label: "Net variance",
        value: (t.actual - t.budget > 0 ? "+" : "") + (t.actual - t.budget).toFixed(1),
        tone: t.actual - t.budget > 0 ? "over" : "under",
        sub: "Actual minus budget",
      }),
      React.createElement(Stat, {
        label: "Over-budget hrs",
        value: t.overHrs.toFixed(1),
        tone: t.overHrs > 0 ? "over" : null,
        sub: overCount + " properties",
      }),
      React.createElement(Stat, {
        label: "Overage cost",
        value: money(t.over),
        tone: t.over > 0 ? "over" : null,
        sub: "Billable budget overage",
      }),
      React.createElement(Stat, { label: "Overtime hrs", value: t.otHrs.toFixed(1), sub: money(t.ot) + " bill-back" }),
      React.createElement(
        "div",
        { className: "bg-panel border border-line rounded px-2.5 py-1.5 flex-1 min-w-[220px]" },
        React.createElement("div", { className: "text-xxs uppercase tracking-wide text-mute font-semibold" }, "Needs attention"),
        React.createElement(
          "div",
          { className: "flex flex-wrap gap-1 mt-1" },
          open0 > 0 && React.createElement(Pill, { tone: "warn" }, open0, " ", open0 === 1 ? "row" : "rows", " with no pay rate"),
          needRate > 0 && React.createElement(Pill, { tone: "warn" }, needRate, " overage lines need a rate"),
          noLine > 0 && React.createElement(Pill, { tone: "warn" }, noLine, " lines with no budget"),
          c.props.filter((P) => P.zero).length > 0 &&
            React.createElement(Pill, { tone: "mute" }, c.props.filter((P) => P.zero).length, " budgeted properties with no hours"),
          !open0 &&
            !needRate &&
            !noLine &&
            React.createElement(Pill, { tone: "under" }, React.createElement(Icon, { n: "Check", s: 11 }), "Nothing open"),
        ),
      ),
    ),
    React.createElement(
      Bar,
      { right: React.createElement("span", { className: "text-mute" }, list.length, " of ", c.props.length, " properties") },
      React.createElement(Search, { id: "dash-q", value: q, onChange: setQ, placeholder: "Find a property" }),
      React.createElement(Sel, {
        id: "dash-only",
        className: "!w-auto inp",
        value: only,
        onChange: setOnly,
        options: [
          ["active", "With budget or hours"],
          ["over", "Over budget only"],
          ["flag", "Flagged only"],
          ["all", "All properties"],
        ],
      }),
      React.createElement(
        "span",
        { className: "text-mute" },
        "Variance is per building and position. Under-budget lines do not offset over-budget ones.",
      ),
    ),
    React.createElement(
      "div",
      { className: "grid-wrap" },
      React.createElement(
        "table",
        { className: "tbl" },
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("th", { style: { width: 22 } }),
            React.createElement("th", null, "Property"),
            React.createElement("th", { className: "n" }, "Budgeted hrs"),
            React.createElement("th", { className: "n" }, "Actual hrs"),
            React.createElement("th", { className: "n" }, "Variance"),
            React.createElement("th", { style: { width: 120 } }, "Used"),
            React.createElement("th", { className: "n" }, "Over-budget hrs"),
            React.createElement("th", { className: "n" }, "Overage cost"),
            React.createElement("th", { className: "n" }, "OT hrs"),
            React.createElement("th", { className: "n" }, "Staff"),
            React.createElement("th", null, "Flags"),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          list.map((P) => {
            const isOpen = open[P.propId],
              pct = P.budget > 0 ? P.actual / P.budget : P.actual > 0 ? 2 : 0,
              tone = P.overHrs > 0 ? "over" : P.zero ? "warn" : P.actual > 0 ? "under" : "mute";
            return React.createElement(
              React.Fragment,
              { key: P.propId },
              React.createElement(
                "tr",
                { className: "row cursor-pointer", onClick: () => setOpen({ ...open, [P.propId]: !isOpen }) },
                React.createElement(
                  "td",
                  { style: { borderLeft: "3px solid var(--" + (tone === "mute" ? "line" : tone) + ")" } },
                  React.createElement(Icon, { n: isOpen ? "ChevronDown" : "ChevronRight", s: 13, className: "text-mute" }),
                ),
                React.createElement(
                  "td",
                  { className: "font-semibold whitespace-nowrap" },
                  P.prop.name,
                  P.prop.internal && React.createElement("span", { className: "text-mute font-normal" }, " (internal)"),
                ),
                React.createElement("td", { className: "n" }, hrs(P.budget)),
                React.createElement("td", { className: "n" }, hrs(P.actual)),
                React.createElement("td", { className: "n" }, React.createElement(Variance, { v: P.variance })),
                React.createElement(
                  "td",
                  null,
                  React.createElement(
                    "div",
                    {
                      className: "h-2 rounded-sm bg-head overflow-hidden",
                      title: P.budget > 0 ? Math.round(pct * 100) + "% of budget" : "No budget",
                    },
                    React.createElement("div", {
                      className: "h-full",
                      style: { width: Math.min(pct, 1) * 100 + "%", background: "var(--" + (pct > 1.0001 ? "over" : "under") + ")" },
                    }),
                  ),
                ),
                React.createElement(
                  "td",
                  { className: "n" },
                  P.overHrs > 0 ? React.createElement("span", { className: "text-over font-semibold" }, P.overHrs.toFixed(2)) : hrs(0),
                ),
                React.createElement(
                  "td",
                  { className: "n" },
                  P.over > 0 ? React.createElement("span", { className: "text-over font-semibold" }, money(P.over)) : moneyZ(0),
                ),
                React.createElement("td", { className: "n" }, hrs(P.otHrs)),
                React.createElement(
                  "td",
                  { className: "n" },
                  P.people.size || React.createElement("span", { className: "text-mute" }, "-"),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(
                    "div",
                    { className: "flex flex-wrap gap-1" },
                    P.overHrs > 0 && React.createElement(Pill, { tone: "over" }, "Over budget"),
                    P.overHrs === 0 && P.actual > 0 && P.budget > 0 && React.createElement(Pill, { tone: "under" }, "Within budget"),
                    P.flags.map((f, i) => React.createElement(Pill, { key: i, tone: f === "No hours logged" ? "mute" : "warn" }, f)),
                    P.notes.map((f, i) => React.createElement(Pill, { key: "n" + i, tone: "mute" }, f)),
                  ),
                ),
              ),
              isOpen &&
                React.createElement(
                  "tr",
                  null,
                  React.createElement("td", { colSpan: 11, className: "!p-0" }, React.createElement(Drill, { P, c, names })),
                ),
            );
          }),
        ),
        React.createElement(
          "tfoot",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("td", null),
            React.createElement("td", null, "Total"),
            React.createElement("td", { className: "n" }, hrs(t.budget)),
            React.createElement("td", { className: "n" }, hrs(t.actual)),
            React.createElement("td", { className: "n" }, React.createElement(Variance, { v: OM.r2(t.actual - t.budget) })),
            React.createElement("td", null),
            React.createElement("td", { className: "n" }, hrs(t.overHrs)),
            React.createElement("td", { className: "n" }, money(t.over)),
            React.createElement("td", { className: "n" }, hrs(t.otHrs)),
            React.createElement("td", null),
            React.createElement("td", null),
          ),
        ),
      ),
    ),
  );
}
function Drill({ P, c, names }) {
  const multi = c.weeks.length > 1;
  const by = new Map();
  for (const r of P.rows) {
    const k = r.empId + "|" + r.position;
    if (!by.has(k))
      by.set(k, {
        empId: r.empId,
        position: r.position,
        reg: 0,
        ot: 0,
        sick: 0,
        vac: 0,
        other: 0,
        emerg: 0,
        bill: 0,
        rate: r.rate,
        wk: {},
        notes: [],
      });
    const g = by.get(k);
    for (const h of OM.HOURS) g[h] += r[h];
    g.bill += r.otBill + r.sickBill + r.vacBill + r.holBill + r.emergBill;
    if (r.holHrs) g.notes.push(r.holHrs.toFixed(2) + " hrs on a holiday at time and a half.");
    if (r.salaried && !g.notes.includes("Salaried: OT billed as regular")) g.notes.push("Salaried: OT billed as regular");
    g.wk[r.week] = (g.wk[r.week] || 0) + r.reg + r.ot;
    if (r.why) g.notes.push(r.why);
    (r.flags || []).forEach((f) => g.notes.includes(f) || g.notes.push(f));
  }
  const people = [...by.values()].sort((a, b) => a.position.localeCompare(b.position) || b.reg - a.reg);
  return React.createElement(
    "div",
    {
      className: "bg-bg border-b border-line px-3 py-2 grid gap-3",
      style: { gridTemplateColumns: "minmax(300px, 2fr) minmax(420px, 3fr)" },
    },
    React.createElement(
      "div",
      null,
      React.createElement("div", { className: "text-xxs uppercase tracking-wide text-mute font-semibold mb-1" }, "Budget lines"),
      React.createElement(
        "table",
        { className: "tbl bg-panel border border-line rounded" },
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("th", null, "Position"),
            React.createElement("th", { className: "n" }, "Budget"),
            React.createElement("th", { className: "n" }, "Actual"),
            React.createElement("th", { className: "n" }, "Variance"),
            React.createElement("th", { className: "n" }, "Rate"),
            React.createElement("th", { className: "n" }, "Overage cost"),
            React.createElement("th", null),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          P.lines
            .filter((L) => L.budget > 0 || L.actual > 0)
            .map((L) =>
              React.createElement(
                "tr",
                { key: L.key },
                React.createElement("td", null, L.position),
                React.createElement("td", { className: "n" }, hrs(L.budget)),
                React.createElement("td", { className: "n" }, hrs(L.actual)),
                React.createElement("td", { className: "n" }, React.createElement(Variance, { v: L.variance })),
                React.createElement(
                  "td",
                  { className: "n" },
                  L.rate == null ? React.createElement("span", { className: "text-mute" }, "-") : money(L.rate),
                ),
                React.createElement("td", { className: "n" }, moneyZ(L.bill)),
                React.createElement(
                  "td",
                  null,
                  L.flag
                    ? React.createElement(Pill, { tone: "warn" }, L.flag)
                    : !L.billable && L.over > 0
                      ? React.createElement(Pill, { tone: "mute" }, "Not billable")
                      : null,
                ),
              ),
            ),
          !P.lines.some((L) => L.budget > 0 || L.actual > 0) &&
            React.createElement(
              "tr",
              null,
              React.createElement("td", { colSpan: 7, className: "text-mute" }, "No budget lines and no hours."),
            ),
        ),
      ),
    ),
    React.createElement(
      "div",
      null,
      React.createElement("div", { className: "text-xxs uppercase tracking-wide text-mute font-semibold mb-1" }, "Who coded hours here"),
      React.createElement(
        "table",
        { className: "tbl bg-panel border border-line rounded" },
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("th", null, "Employee"),
            React.createElement("th", null, "Position"),
            multi && c.weeks.map((w) => React.createElement("th", { key: w, className: "n" }, OM.fmtWeek(w).replace(/\/\d{4}$/, ""))),
            React.createElement("th", { className: "n" }, "Reg"),
            React.createElement("th", { className: "n" }, "OT"),
            React.createElement("th", { className: "n" }, "Sick"),
            React.createElement("th", { className: "n" }, "Vac"),
            React.createElement("th", { className: "n" }, "Rate"),
            React.createElement("th", { className: "n" }, "Bill-back"),
            React.createElement("th", null, "Notes"),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          people.map((g, i) =>
            React.createElement(
              "tr",
              { key: i },
              React.createElement("td", { className: "whitespace-nowrap" }, names.emp(g.empId)),
              React.createElement("td", null, g.position),
              multi && c.weeks.map((w) => React.createElement("td", { key: w, className: "n" }, hrs(g.wk[w]))),
              React.createElement("td", { className: "n" }, hrs(g.reg)),
              React.createElement(
                "td",
                { className: "n" },
                g.ot > 0 ? React.createElement("span", { className: "text-over" }, g.ot.toFixed(2)) : hrs(0),
              ),
              React.createElement("td", { className: "n" }, hrs(g.sick)),
              React.createElement("td", { className: "n" }, hrs(g.vac)),
              React.createElement(
                "td",
                { className: "n" },
                g.rate ? money(g.rate.reg) : React.createElement(Pill, { tone: "warn" }, "No rate"),
              ),
              React.createElement("td", { className: "n" }, moneyZ(g.bill)),
              React.createElement("td", { className: "text-mute", style: { maxWidth: 260 } }, g.notes.slice(0, 2).join(" ")),
            ),
          ),
          !people.length &&
            React.createElement(
              "tr",
              null,
              React.createElement(
                "td",
                { colSpan: 10 + (multi ? c.weeks.length : 0), className: "text-mute" },
                "No hours were logged at this property in the selected period.",
              ),
            ),
        ),
      ),
    ),
  );
}
function Empty({ ctx }) {
  return React.createElement(
    "div",
    { className: "bg-panel border border-line rounded p-6 max-w-xl" },
    React.createElement("h2", { className: "font-disp font-semibold text-sm mb-1" }, "No timesheets loaded for ", OM.monthName(ctx.month)),
    React.createElement(
      "p",
      { className: "text-mute mb-3" },
      "Import the Timesheets Employee(s) Report to see budgets against actual hours.",
    ),
    React.createElement(
      "button",
      { className: "btn-p", onClick: () => ctx.go("import") },
      React.createElement(Icon, { n: "Upload" }),
      "Go to Import",
    ),
  );
}
function ImportView({ ctx }) {
  const { state, can, names } = ctx;
  const [pending, setPending] = useState(null);
  const [mapping, setMapping] = useState({ emps: {}, sites: {}, pos: {} });
  const [err, setErr] = useState("");
  const [drag, setDrag] = useState(false);
  const [done, setDone] = useState(null);
  const file = useRef(null);
  // weeks in a locked month are left out of an import until the Controller unlocks that month
  const parsed = useMemo(() => (pending ? OM.withoutLockedWeeks(state, pending.parsed) : null), [pending, state.periods]);
  const lockedWeeks = pending ? pending.parsed.weeks.filter((w) => OM.weekLocked(state, w)) : [];
  const built = useMemo(() => (pending ? OM.buildImport(state, parsed, mapping) : null), [pending, parsed, mapping, state]);
  const read = async (files) => {
    setErr("");
    setDone(null);
    try {
      let all = null;
      const fn = [];
      for (const f of files) {
        const p = OM.parseTimesheet(await f.text());
        fn.push(f.name);
        if (!all) all = p;
        else {
          const off = all.punches.length;
          p.punches.forEach((x) => (x.seq += off));
          all = {
            punches: all.punches.concat(p.punches),
            days: all.days.concat(p.days),
            weekTotals: all.weekTotals.concat(p.weekTotals),
            warnings: all.warnings.concat(p.warnings),
            from: all.from < p.from ? all.from : p.from,
            to: all.to > p.to ? all.to : p.to,
            weeks: [...new Set(all.weeks.concat(p.weeks))].sort(),
          };
        }
      }
      const seen = new Set(),
        dup = all.punches.filter((x) => {
          const k = [x.num, x.date, x.site, x.t, x.hours, x.kind].join("|");
          if (seen.has(k)) return true;
          seen.add(k);
          return false;
        }).length;
      if (dup && files.length > 1)
        all.warnings.push(dup + " punch rows appear in more than one file. Import one file per week, or a single file for the month.");
      setMapping({ emps: {}, sites: {}, pos: {} });
      setPending({ parsed: all, name: fn.join(", ") });
    } catch (e) {
      setErr(e.message || "That file could not be read.");
      setPending(null);
    }
  };
  const commit = () => {
    const who = ctx.who;
    ctx.setState((s) => {
      const open = OM.withoutLockedWeeks(s, pending.parsed);
      return open.weeks.length ? OM.commitImport(s, open, OM.buildImport(s, open, mapping), mapping, who, pending.name) : s;
    });
    ctx.pick(OM.monthOf(built.weeks[built.weeks.length - 1]), built.weeks.length === 1 ? built.weeks[0] : "");
    setDone({ weeks: built.weeks, rows: built.weeks.reduce((a, w) => a + built.rowsByWeek[w].length, 0) });
    setPending(null);
  };
  const propOpts = state.properties
    .filter((p) => p.active !== false)
    .map((p) => [p.id, p.name])
    .sort((a, b) => a[1].localeCompare(b[1], void 0, { numeric: true }));
  const empOpts = state.employees.map((e) => [e.id, e.name + (e.num ? " (#" + e.num + ")" : "")]).sort((a, b) => a[1].localeCompare(b[1]));
  if (!pending)
    return React.createElement(
      "div",
      { className: "max-w-3xl" },
      !can.import &&
        React.createElement(
          "div",
          { className: "mb-2" },
          React.createElement(ReadOnly, { why: "only the Clerk or Controller can import" }),
        ),
      React.createElement(
        "div",
        {
          onDragOver: (e) => {
            e.preventDefault();
            setDrag(true);
          },
          onDragLeave: () => setDrag(false),
          onDrop: (e) => {
            e.preventDefault();
            setDrag(false);
            if (can.import && e.dataTransfer.files.length) read([...e.dataTransfer.files]);
          },
          className: "rounded border-2 border-dashed p-8 text-center bg-panel " + (drag ? "border-accent bg-accentbg" : "border-line"),
        },
        React.createElement(
          "div",
          { className: "flex justify-center mb-2 text-accent" },
          React.createElement(Icon, { n: "FileSpreadsheet", s: 30 }),
        ),
        React.createElement("div", { className: "font-disp font-semibold text-sm" }, "Drop the Timesheets Employee(s) Report here"),
        React.createElement(
          "p",
          { className: "text-mute mt-1 mb-3" },
          "CSV export. One week or a whole month, one file or several. Nothing is saved until you review and commit.",
        ),
        React.createElement("input", {
          ref: file,
          id: "import-file",
          type: "file",
          accept: ".csv,text/csv",
          multiple: true,
          className: "hidden",
          onChange: (e) => {
            if (e.target.files.length) read([...e.target.files]);
            e.target.value = "";
          },
        }),
        React.createElement(
          "button",
          { className: "btn-p", disabled: !can.import, onClick: () => file.current.click() },
          React.createElement(Icon, { n: "Upload" }),
          "Choose file",
        ),
      ),
      err &&
        React.createElement(
          "div",
          { className: "mt-2 bg-overbg text-over rounded px-3 py-2 flex gap-2" },
          React.createElement(Icon, { n: "AlertTriangle" }),
          err,
        ),
      done &&
        React.createElement(
          "div",
          { className: "mt-2 bg-underbg text-under rounded px-3 py-2 flex items-center gap-2" },
          React.createElement(Icon, { n: "Check" }),
          "Imported ",
          done.rows,
          " ledger rows for week ending ",
          done.weeks.map(OM.fmtWeek).join(", "),
          ".",
          React.createElement("button", { className: "btn ml-auto", onClick: () => ctx.go("ledger") }, "Review in ledger"),
          React.createElement("button", { className: "btn", onClick: () => ctx.go("dashboard") }, "Open dashboard"),
        ),
      React.createElement(
        "div",
        { className: "mt-3 bg-panel border border-line rounded" },
        React.createElement("div", { className: "px-3 py-1.5 border-b border-line font-semibold" }, "Weeks on file"),
        React.createElement(
          "table",
          { className: "tbl" },
          React.createElement(
            "thead",
            null,
            React.createElement(
              "tr",
              null,
              React.createElement("th", null, "Week ending"),
              React.createElement("th", null, "Month"),
              React.createElement("th", { className: "n" }, "Rows"),
              React.createElement("th", { className: "n" }, "Hours"),
              React.createElement("th", null, "Source"),
              React.createElement("th", null, "Loaded by"),
              React.createElement("th", null),
            ),
          ),
          React.createElement(
            "tbody",
            null,
            Object.keys(state.weeks)
              .sort()
              .reverse()
              .map((w) => {
                const k = state.weeks[w];
                return React.createElement(
                  "tr",
                  { key: w },
                  React.createElement("td", null, OM.fmtWeek(w)),
                  React.createElement("td", null, OM.monthName(OM.monthOf(w))),
                  React.createElement("td", { className: "n" }, k.rows.length),
                  React.createElement(
                    "td",
                    { className: "n" },
                    hrs(k.rows.reduce((a, r) => a + r.reg + r.ot + r.sick + r.vac + r.other + r.emerg, 0)),
                  ),
                  React.createElement("td", { className: "text-mute" }, k.file),
                  React.createElement("td", { className: "text-mute" }, k.by),
                  React.createElement(
                    "td",
                    { className: "n" },
                    OM.weekLocked(state, w) &&
                      React.createElement(
                        Pill,
                        { tone: "warn", title: "This month is locked. Unlock it in the Billback manager to replace or remove its weeks." },
                        React.createElement(Icon, { n: "Lock", s: 11 }),
                        "Locked",
                      ),
                    can.import &&
                      !OM.weekLocked(state, w) &&
                      React.createElement(
                        "button",
                        {
                          className: "btn",
                          title: "Remove this week",
                          onClick: () =>
                            ctx.confirm(
                              "Remove week ending " + OM.fmtWeek(w) + "?",
                              "All " + k.rows.length + " ledger rows for this week are deleted, including manual edits.",
                              () =>
                                ctx.update(
                                  (s) => {
                                    const weeks = { ...s.weeks };
                                    delete weeks[w];
                                    return { ...s, weeks };
                                  },
                                  "Removed week",
                                  OM.fmtWeek(w),
                                ),
                            ),
                        },
                        React.createElement(Icon, { n: "Trash2", s: 12 }),
                      ),
                  ),
                );
              }),
          ),
        ),
      ),
    );
  const R = built.recon,
    ok = Math.abs(R.diff) < 0.02,
    replace = built.weeks.filter((w) => state.weeks[w]);
  const blocked = !built.weeks.length || built.unmatchedSites.some((u) => !u.choice);
  const lockedMonths = [...new Set(lockedWeeks.map(OM.monthOf))].map(OM.monthName).join(" and ");
  return React.createElement(
    "div",
    { className: "flex flex-col h-full min-h-0" },
    lockedWeeks.length > 0 &&
      React.createElement(
        "div",
        { id: "import-locked", className: "mb-2 bg-warnbg text-warn rounded px-3 py-1.5 flex items-center gap-2" },
        React.createElement(Icon, { n: "Lock" }),
        lockedMonths +
          " is locked, so week ending " +
          lockedWeeks.map(OM.fmtWeek).join(", ") +
          (built.weeks.length ? " will be left out. The other weeks can still be imported." : " cannot be imported.") +
          " To change it, the Controller unlocks the month in the Billback manager first.",
      ),
    React.createElement(
      Bar,
      {
        right: React.createElement(
          React.Fragment,
          null,
          React.createElement(
            "button",
            { className: "btn", onClick: () => setPending(null) },
            React.createElement(Icon, { n: "X" }),
            "Discard",
          ),
          React.createElement(
            "button",
            {
              id: "import-commit",
              className: "btn-p",
              disabled: blocked,
              onClick: () =>
                replace.length
                  ? ctx.confirm(
                      "Replace week ending " + replace.map(OM.fmtWeek).join(", ") + "?",
                      "These weeks already have ledger rows. Committing replaces them, including any manual corrections.",
                      commit,
                    )
                  : commit(),
            },
            React.createElement(Icon, { n: "Check" }),
            "Commit ",
            built.weeks.reduce((a, w) => a + built.rowsByWeek[w].length, 0),
            " rows to the ledger",
          ),
        ),
      },
      React.createElement("span", { className: "font-semibold" }, pending.name),
      React.createElement(
        "span",
        { className: "text-mute" },
        pending.parsed.from,
        " to ",
        pending.parsed.to,
        ", week ending ",
        built.weeks.map(OM.fmtWeek).join(", ") || "none",
      ),
    ),
    React.createElement(
      "div",
      { className: "flex flex-wrap gap-2 mb-2" },
      React.createElement(Stat, { label: "Punch rows", value: parsed.punches.length, sub: built.people.length + " employees" }),
      React.createElement(Stat, { label: "Worked hrs", value: R.worked.toFixed(2) }),
      React.createElement(Stat, { label: "PTO hrs", value: R.pto.toFixed(2) }),
      React.createElement(Stat, { label: "Overtime hrs", value: R.ot.toFixed(2), sub: "Report says " + R.reportOT.toFixed(2) }),
      React.createElement(Stat, {
        label: "Report total",
        value: R.reportTotal.toFixed(2),
        sub: R.skipped ? R.skipped.toFixed(2) + " hrs left out" : "Weekly total rows",
      }),
      React.createElement(Stat, {
        label: "Unreconciled",
        value: R.diff.toFixed(2),
        tone: ok ? "under" : "over",
        sub: ok ? "Ties to the report" : "Does not tie to the report",
      }),
      replace.length > 0 &&
        React.createElement(
          "div",
          { className: "bg-warnbg text-warn rounded px-2.5 py-1.5 flex items-center gap-1.5 max-w-xs" },
          React.createElement(Icon, { n: "AlertTriangle" }),
          "Week ending ",
          replace.map(OM.fmtWeek).join(", "),
          " is already loaded and will be replaced.",
        ),
    ),
    React.createElement(
      "div",
      {
        className: "flex-1 min-h-0 overflow-auto grid gap-2 content-start",
        style: { gridTemplateColumns: "repeat(auto-fit, minmax(440px, 1fr))" },
      },
      React.createElement(
        "section",
        { className: "bg-panel border border-line rounded" },
        React.createElement(
          "div",
          { className: "px-3 py-1.5 border-b border-line font-semibold flex items-center gap-2" },
          "Sites not found ",
          React.createElement(Pill, { tone: built.unmatchedSites.length ? "warn" : "under" }, built.unmatchedSites.length),
          React.createElement("span", { className: "text-mute font-normal" }, "Your choice is remembered for the next import."),
        ),
        React.createElement(
          "table",
          { className: "tbl" },
          React.createElement(
            "thead",
            null,
            React.createElement(
              "tr",
              null,
              React.createElement("th", null, "Site on the report"),
              React.createElement("th", { className: "n" }, "Hours"),
              React.createElement("th", { className: "n" }, "Staff"),
              React.createElement("th", null, "Post to"),
            ),
          ),
          React.createElement(
            "tbody",
            null,
            built.unmatchedSites.map((u) =>
              React.createElement(
                "tr",
                { key: u.key },
                React.createElement("td", null, u.label),
                React.createElement("td", { className: "n" }, u.hours.toFixed(2)),
                React.createElement("td", { className: "n" }, u.people),
                React.createElement(
                  "td",
                  null,
                  React.createElement(Sel, {
                    id: "site-" + OM.norm(u.key),
                    className: "inp",
                    value: u.choice,
                    onChange: (v) => setMapping({ ...mapping, sites: { ...mapping.sites, [u.key]: v } }),
                    options: (u.blank ? [] : [["new", 'Create new property "' + u.label + '"']]).concat(
                      [["skip", "Leave these hours out"]],
                      propOpts.map(([id, n]) => [id, n + (id === u.suggestion ? " (suggested)" : "")]),
                    ),
                  }),
                ),
              ),
            ),
            !built.unmatchedSites.length &&
              React.createElement(
                "tr",
                null,
                React.createElement("td", { colSpan: 4, className: "text-mute" }, "Every site matched a property."),
              ),
          ),
        ),
      ),
      React.createElement(
        "section",
        { className: "bg-panel border border-line rounded" },
        React.createElement(
          "div",
          { className: "px-3 py-1.5 border-b border-line font-semibold flex items-center gap-2" },
          "Employees not found ",
          React.createElement(Pill, { tone: built.unmatchedEmps.length ? "warn" : "under" }, built.unmatchedEmps.length),
          React.createElement("span", { className: "text-mute font-normal" }, "Matched by Employee # from now on."),
        ),
        React.createElement(
          "div",
          { style: { maxHeight: 300 }, className: "overflow-auto" },
          React.createElement(
            "table",
            { className: "tbl" },
            React.createElement(
              "thead",
              null,
              React.createElement(
                "tr",
                null,
                React.createElement("th", null, "#"),
                React.createElement("th", null, "Name on the report"),
                React.createElement("th", { className: "n" }, "Hours"),
                React.createElement("th", null, "Treat as"),
                React.createElement("th", null, "Position"),
              ),
            ),
            React.createElement(
              "tbody",
              null,
              built.unmatchedEmps.map((u) =>
                React.createElement(
                  "tr",
                  { key: u.num },
                  React.createElement("td", null, u.num),
                  React.createElement("td", null, u.name),
                  React.createElement("td", { className: "n" }, u.hours.toFixed(2)),
                  React.createElement(
                    "td",
                    { style: { minWidth: 190 } },
                    React.createElement(Sel, {
                      id: "emp-" + u.num,
                      className: "inp",
                      value: u.choice,
                      onChange: (v) => setMapping({ ...mapping, emps: { ...mapping.emps, [u.num]: v } }),
                      options: [["new", "New employee"]].concat(
                        empOpts.map(([id, n]) => [id, n + (id === u.suggestion ? " (suggested)" : "")]),
                      ),
                    }),
                  ),
                  React.createElement(
                    "td",
                    null,
                    u.choice === "new"
                      ? React.createElement(Sel, {
                          id: "pos-" + u.num,
                          className: "inp",
                          value: mapping.pos[u.num] || "",
                          onChange: (v) => setMapping({ ...mapping, pos: { ...mapping.pos, [u.num]: v } }),
                          options: [["", "From the property budget"]].concat(POSITIONS.map((p) => [p, p])),
                        })
                      : React.createElement("span", { className: "text-mute" }, "From their record"),
                  ),
                ),
              ),
              !built.unmatchedEmps.length &&
                React.createElement(
                  "tr",
                  null,
                  React.createElement("td", { colSpan: 5, className: "text-mute" }, "Every employee matched."),
                ),
            ),
          ),
        ),
      ),
      React.createElement(
        "section",
        { className: "bg-panel border border-line rounded" },
        React.createElement(
          "div",
          { className: "px-3 py-1.5 border-b border-line font-semibold flex items-center gap-2" },
          "Things to check ",
          React.createElement(Pill, { tone: "mute" }, built.issues.length),
        ),
        React.createElement(
          "ul",
          { className: "px-3 py-1.5 space-y-1 overflow-auto", style: { maxHeight: 220 } },
          built.issues.map((x, i) =>
            React.createElement(
              "li",
              { key: i, className: "flex gap-1.5" },
              React.createElement(Icon, {
                n: x.kind === "warn" ? "AlertTriangle" : "Info",
                s: 13,
                className: x.kind === "warn" ? "text-warn mt-0.5" : "text-mute mt-0.5",
              }),
              React.createElement("span", null, x.text),
            ),
          ),
          !built.issues.length && React.createElement("li", { className: "text-mute" }, "Nothing unusual."),
        ),
      ),
      React.createElement(
        "section",
        { className: "bg-panel border border-line rounded", style: { gridColumn: "1 / -1" } },
        React.createElement("div", { className: "px-3 py-1.5 border-b border-line font-semibold" }, "Preview of ledger rows"),
        React.createElement(
          "div",
          { className: "overflow-auto", style: { maxHeight: 340 } },
          React.createElement(
            "table",
            { className: "tbl" },
            React.createElement(
              "thead",
              null,
              React.createElement(
                "tr",
                null,
                React.createElement("th", null, "Week"),
                React.createElement("th", null, "Employee"),
                React.createElement("th", null, "Property"),
                React.createElement("th", null, "Position"),
                React.createElement("th", { className: "n" }, "Reg"),
                React.createElement("th", { className: "n" }, "OT"),
                React.createElement("th", { className: "n" }, "Sick"),
                React.createElement("th", { className: "n" }, "Vac"),
                React.createElement("th", { className: "n" }, "Other PTO"),
                React.createElement("th", null, "Flags"),
              ),
            ),
            React.createElement(
              "tbody",
              null,
              built.weeks.flatMap((w) =>
                built.rowsByWeek[w].map((r) => {
                  const person = r.empId.indexOf("new:") === 0 ? built.people.find((p) => "new:" + p.num === r.empId) : null;
                  const site = r.propId.indexOf("new:") === 0 ? built.unmatchedSites.find((u) => "new:" + u.key === r.propId) : null;
                  return React.createElement(
                    "tr",
                    { key: r.id },
                    React.createElement("td", null, OM.fmtWeek(w)),
                    React.createElement("td", { className: "whitespace-nowrap" }, person ? person.name : names.emp(r.empId)),
                    React.createElement("td", { className: "whitespace-nowrap" }, site ? site.label : names.prop(r.propId)),
                    React.createElement("td", null, r.position),
                    React.createElement("td", { className: "n" }, hrs(r.reg)),
                    React.createElement("td", { className: "n" }, hrs(r.ot)),
                    React.createElement("td", { className: "n" }, hrs(r.sick)),
                    React.createElement("td", { className: "n" }, hrs(r.vac)),
                    React.createElement("td", { className: "n" }, hrs(r.other)),
                    React.createElement(
                      "td",
                      null,
                      React.createElement(
                        "div",
                        { className: "flex flex-wrap gap-1" },
                        (r.flags || []).map((f) => React.createElement(Pill, { key: f, tone: "warn" }, f)),
                      ),
                    ),
                  );
                }),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
function Ledger({ ctx }) {
  const { state, c, can, names, locked } = ctx;
  const [q, setQ] = useState("");
  const [fp, setFp] = useState("");
  const [only, setOnly] = useState("");
  const [split, setSplit] = useState(null);
  const edit = can.ledger && !locked;
  const multi = c.weeks.length > 1;
  const propOpts = useMemo(
    () => state.properties.map((p) => [p.id, p.name]).sort((a, b) => a[1].localeCompare(b[1], void 0, { numeric: true })),
    [state.properties],
  );
  const empOpts = useMemo(() => state.employees.map((e) => [e.id, e.name]).sort((a, b) => a[1].localeCompare(b[1])), [state.employees]);
  const rows = c.rows.filter(
    (r) =>
      (!fp || r.propId === fp) &&
      (!only ||
        (only === "flag" ? (r.flags && r.flags.length) || r.missing : only === "edit" ? r.edited : only === "ot" ? r.ot > 0 : true)) &&
      (!q || (names.emp(r.empId) + " " + names.prop(r.propId) + " " + r.position).toLowerCase().includes(q.toLowerCase())),
  );
  const set = (r, patch, what) =>
    ctx.update(
      (s) => ({
        ...s,
        weeks: {
          ...s.weeks,
          [r.week]: {
            ...s.weeks[r.week],
            rows: s.weeks[r.week].rows.map((x) => (x.id === r.id ? { ...x, ...patch, edited: true, editedBy: ctx.who.name } : x)),
          },
        },
      }),
      "Edited timesheet row",
      names.emp(r.empId) + " at " + names.prop(r.propId) + ", week ending " + OM.fmtWeek(r.week) + ": " + what,
    );
  // shown only when the period holds a holiday billed at time and a half
  const holCol = c.holidays.some((x) => x.choice === "bill");
  const holWeek = (w) => c.holidays.some((x) => x.choice === "bill" && OM.weekEnding(x.date) === w);
  const tot = rows.reduce(
    (a, r) => {
      OM.HOURS.forEach((h) => (a[h] += r[h]));
      return a;
    },
    { reg: 0, ot: 0, sick: 0, vac: 0, other: 0, emerg: 0 },
  );
  if (!c.weeks.length) return React.createElement(Empty, { ctx });
  const addRow = () => {
    const w = ctx.week || c.weeks[c.weeks.length - 1];
    ctx.update(
      (s) => ({
        ...s,
        weeks: {
          ...s.weeks,
          [w]: {
            ...s.weeks[w],
            rows: [
              {
                id: OM.uid("r"),
                empId: empOpts[0][0],
                propId: fp || propOpts[0][0],
                position: "Super",
                reg: 0,
                ot: 0,
                sick: 0,
                vac: 0,
                other: 0,
                emerg: 0,
                src: "manual",
                edited: true,
                editedBy: ctx.who.name,
              },
            ].concat(s.weeks[w].rows),
          },
        },
      }),
      "Added timesheet row",
      "Week ending " + OM.fmtWeek(w),
    );
    setOnly("edit");
  };
  return React.createElement(
    "div",
    { className: "flex flex-col h-full min-h-0" },
    React.createElement(
      Bar,
      {
        right: React.createElement(
          React.Fragment,
          null,
          locked && React.createElement(ReadOnly, { why: OM.monthName(ctx.month) + " is locked" }),
          !can.ledger && React.createElement(ReadOnly, { why: "only the Clerk or Controller can correct time" }),
          React.createElement(
            "button",
            { className: "btn", disabled: !edit, onClick: addRow },
            React.createElement(Icon, { n: "Plus" }),
            "Add row",
          ),
        ),
      },
      React.createElement(Search, { id: "led-q", value: q, onChange: setQ, placeholder: "Employee, property or position" }),
      React.createElement(Sel, {
        id: "led-prop",
        className: "!w-auto inp",
        value: fp,
        onChange: setFp,
        options: [["", "All properties"]].concat(propOpts),
      }),
      React.createElement(Sel, {
        id: "led-only",
        className: "!w-auto inp",
        value: only,
        onChange: setOnly,
        options: [
          ["", "All rows"],
          ["flag", "Flagged"],
          ["ot", "With overtime"],
          ["edit", "Manually edited"],
        ],
      }),
      React.createElement(
        "span",
        { className: "text-mute" },
        rows.length,
        " rows. Click a cell to correct it. Use Split to move hours to another building.",
      ),
    ),
    React.createElement(
      "div",
      { className: "grid-wrap" },
      React.createElement(
        "table",
        { className: "tbl" },
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            multi && React.createElement("th", null, "Week"),
            React.createElement("th", null, "Employee"),
            React.createElement("th", null, "Property"),
            React.createElement("th", null, "Position"),
            React.createElement("th", { className: "n" }, "Regular"),
            React.createElement("th", { className: "n" }, "Overtime"),
            React.createElement("th", { className: "n" }, "Sick"),
            React.createElement("th", { className: "n" }, "Vacation"),
            React.createElement("th", { className: "n" }, "Other PTO"),
            React.createElement("th", { className: "n" }, "Emergency"),
            React.createElement("th", { className: "n" }, "Total"),
            holCol &&
              React.createElement(
                "th",
                { className: "n", title: "Regular hours worked on a holiday. Part of Regular, not extra hours." },
                "Of which holiday",
              ),
            React.createElement("th", { className: "n" }, "Rate"),
            React.createElement("th", null, "Flags and notes"),
            React.createElement("th", null),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          rows.slice(0, 600).map((r) =>
            React.createElement(
              "tr",
              { key: r.id, className: "row" },
              multi && React.createElement("td", { className: "text-mute whitespace-nowrap" }, OM.fmtWeek(r.week).replace(/\/\d{4}$/, "")),
              React.createElement(
                "td",
                { className: "whitespace-nowrap" },
                r.edited &&
                  React.createElement("span", {
                    title: "Edited by " + (r.editedBy || ""),
                    className: "inline-block w-1.5 h-1.5 rounded-full bg-accent mr-1 align-middle",
                  }),
                r.src === "manual"
                  ? React.createElement(Sel, {
                      className: "!w-44",
                      value: r.empId,
                      disabled: !edit,
                      onChange: (v) => set(r, { empId: v }, "employee set to " + names.emp(v)),
                      options: empOpts,
                    })
                  : names.emp(r.empId),
              ),
              React.createElement(
                "td",
                null,
                React.createElement(Sel, {
                  className: "!w-40",
                  value: r.propId,
                  disabled: !edit,
                  onChange: (v) => set(r, { propId: v }, "moved to " + names.prop(v)),
                  options: propOpts,
                }),
              ),
              React.createElement(
                "td",
                null,
                React.createElement(Sel, {
                  className: "!w-28",
                  value: r.position,
                  disabled: !edit,
                  onChange: (v) => set(r, { position: v }, "position " + r.position + " to " + v),
                  options: POSITIONS.includes(r.position) ? POSITIONS : [r.position].concat(POSITIONS),
                }),
              ),
              OM.HOURS.map((h) =>
                React.createElement(
                  "td",
                  { key: h, className: "n", style: { width: 70 } },
                  React.createElement(Edit, {
                    num: true,
                    value: r[h],
                    disabled: !edit,
                    className: h === "ot" && r.ot > 0 ? "text-over font-semibold" : "",
                    onCommit: (v) => set(r, { [h]: Math.max(0, OM.r2(v)) }, h + " " + r[h] + " to " + v),
                  }),
                ),
              ),
              React.createElement("td", { className: "n font-semibold" }, hrs(r.reg + r.ot + r.sick + r.vac + r.other + r.emerg)),
              holCol &&
                React.createElement(
                  "td",
                  { className: "n", style: { width: 70 } },
                  holWeek(r.week) &&
                    React.createElement(Edit, {
                      num: true,
                      value: r.holHrs,
                      disabled: !edit,
                      title: "Regular hours worked on the holiday",
                      onCommit: (v) => set(r, { hol: Math.max(0, OM.r2(v)) }, "holiday hours " + r.holHrs + " to " + v),
                    }),
                ),
              React.createElement(
                "td",
                { className: "n" },
                r.rate
                  ? React.createElement(
                      "span",
                      { title: r.rate.src === "site" ? "Site-specific rate" : "Employee rate" },
                      money(r.rate.reg),
                      r.rate.supp ? React.createElement("span", { className: "text-mute" }, " +", r.rate.supp) : null,
                    )
                  : React.createElement(Pill, { tone: "warn" }, "No rate"),
              ),
              React.createElement(
                "td",
                { style: { maxWidth: 230 } },
                React.createElement(
                  "div",
                  { className: "flex gap-1 items-center overflow-hidden" },
                  r.salaried &&
                    React.createElement(
                      Pill,
                      { tone: "mute", title: "Salaried: these overtime hours are billed as regular hours" },
                      "Salaried",
                    ),
                  (r.flags || []).map((f) => React.createElement(Pill, { key: f, tone: "warn" }, f)),
                  r.why && React.createElement(Pill, { tone: "accent", title: r.why }, "OT rule"),
                  React.createElement(
                    "span",
                    { className: "text-mute truncate", title: (r.why ? r.why + " " : "") + (r.note || "") },
                    r.why || r.note,
                  ),
                ),
              ),
              React.createElement(
                "td",
                { className: "whitespace-nowrap n" },
                edit &&
                  React.createElement(
                    React.Fragment,
                    null,
                    React.createElement(
                      "button",
                      { className: "btn !py-0.5", title: "Move some of these hours to another property", onClick: () => setSplit(r) },
                      React.createElement(Icon, { n: "Split", s: 12 }),
                      "Split",
                    ),
                    " ",
                    React.createElement(
                      "button",
                      {
                        className: "btn !py-0.5",
                        title: "Delete row",
                        onClick: () =>
                          ctx.confirm(
                            "Delete this row?",
                            names.emp(r.empId) + " at " + names.prop(r.propId) + ", " + (r.reg + r.ot).toFixed(2) + " hrs.",
                            () =>
                              ctx.update(
                                (s) => ({
                                  ...s,
                                  weeks: {
                                    ...s.weeks,
                                    [r.week]: { ...s.weeks[r.week], rows: s.weeks[r.week].rows.filter((x) => x.id !== r.id) },
                                  },
                                }),
                                "Deleted timesheet row",
                                names.emp(r.empId) + " at " + names.prop(r.propId),
                              ),
                          ),
                      },
                      React.createElement(Icon, { n: "Trash2", s: 12 }),
                    ),
                  ),
              ),
            ),
          ),
        ),
        React.createElement(
          "tfoot",
          null,
          React.createElement(
            "tr",
            null,
            multi && React.createElement("td", null),
            React.createElement(
              "td",
              { colSpan: 3 },
              "Total, ",
              rows.length,
              " rows",
              rows.length > 600 ? " (first 600 shown, filter to see the rest)" : "",
            ),
            OM.HOURS.map((h) => React.createElement("td", { key: h, className: "n" }, hrs(tot[h]))),
            React.createElement("td", { className: "n" }, hrs(OM.HOURS.reduce((a, h) => a + tot[h], 0))),
            holCol && React.createElement("td", { className: "n" }, hrs(rows.reduce((a, r) => a + r.holHrs, 0))),
            React.createElement("td", { colSpan: 3 }),
          ),
        ),
      ),
    ),
    split && React.createElement(SplitModal, { r: split, ctx, propOpts, onClose: () => setSplit(null) }),
  );
}
function SplitModal({ r, ctx, propOpts, onClose }) {
  const [to, setTo] = useState(propOpts.find((p) => p[0] !== r.propId)[0]);
  const [reg, setReg] = useState("");
  const [ot, setOt] = useState("");
  const [pos, setPos] = useState(r.position);
  const a = Math.min(parseFloat(reg) || 0, r.reg),
    b = Math.min(parseFloat(ot) || 0, r.ot),
    ok = a + b > 0;
  const go = () => {
    ctx.update(
      (s) => {
        const wk = s.weeks[r.week];
        const rows = [];
        for (const x of wk.rows) {
          if (x.id !== r.id) {
            rows.push(x);
            continue;
          }
          // the daily hours, used for holidays, move in the same proportion
          const k = x.reg + x.ot > 0 ? (a + b) / (x.reg + x.ot) : 0;
          const part = (f) => ({
            ...(x.days ? { days: Object.fromEntries(Object.entries(x.days).map(([d, v]) => [d, v * f])) } : {}),
            ...(x.hol != null ? { hol: OM.r2(x.hol * f) } : {}),
          });
          rows.push({ ...x, ...part(1 - k), reg: OM.r2(x.reg - a), ot: OM.r2(x.ot - b), edited: true, editedBy: ctx.who.name });
          rows.push({
            ...part(k),
            id: OM.uid("r"),
            empId: x.empId,
            propId: to,
            position: pos,
            reg: OM.r2(a),
            ot: OM.r2(b),
            sick: 0,
            vac: 0,
            other: 0,
            emerg: 0,
            src: "split",
            edited: true,
            editedBy: ctx.who.name,
            note: "Split from " + ctx.names.prop(x.propId),
          });
        }
        return { ...s, weeks: { ...s.weeks, [r.week]: { ...wk, rows } } };
      },
      "Split timesheet row",
      ctx.names.emp(r.empId) + ": " + (a + b).toFixed(2) + " hrs moved from " + ctx.names.prop(r.propId) + " to " + ctx.names.prop(to),
    );
    onClose();
  };
  return React.createElement(
    Modal,
    {
      title: "Split hours: " + ctx.names.emp(r.empId),
      onClose,
      footer: React.createElement(
        React.Fragment,
        null,
        React.createElement("button", { className: "btn", onClick: onClose }, "Cancel"),
        React.createElement("button", { id: "split-go", className: "btn-p", disabled: !ok, onClick: go }, "Move hours"),
      ),
    },
    React.createElement(
      "p",
      { className: "text-mute mb-2" },
      "Logged at ",
      ctx.names.prop(r.propId),
      ", week ending ",
      OM.fmtWeek(r.week),
      ": ",
      r.reg.toFixed(2),
      " regular and ",
      r.ot.toFixed(2),
      " overtime hours.",
    ),
    React.createElement(
      "div",
      { className: "grid grid-cols-2 gap-2" },
      React.createElement(
        "label",
        { className: "flex flex-col gap-0.5" },
        "Move to property",
        React.createElement(Sel, {
          id: "split-to",
          className: "inp",
          value: to,
          onChange: setTo,
          options: propOpts.filter((p) => p[0] !== r.propId),
        }),
      ),
      React.createElement(
        "label",
        { className: "flex flex-col gap-0.5" },
        "Position there",
        React.createElement(Sel, { id: "split-pos", className: "inp", value: pos, onChange: setPos, options: POSITIONS }),
      ),
      React.createElement(
        "label",
        { className: "flex flex-col gap-0.5" },
        "Regular hours to move",
        React.createElement("input", {
          id: "split-reg",
          className: "inp",
          inputMode: "decimal",
          value: reg,
          onChange: (e) => setReg(e.target.value),
          placeholder: "up to " + r.reg.toFixed(2),
        }),
      ),
      React.createElement(
        "label",
        { className: "flex flex-col gap-0.5" },
        "Overtime hours to move",
        React.createElement("input", {
          id: "split-ot",
          className: "inp",
          inputMode: "decimal",
          value: ot,
          onChange: (e) => setOt(e.target.value),
          placeholder: "up to " + r.ot.toFixed(2),
        }),
      ),
    ),
  );
}
// locking a month also keeps the billing rules in force, so changing them later does not move invoiced figures
const lockPeriod = (p, s, locked) => {
  const { rules, ...rest } = p;
  return locked ? { ...rest, status: "open" } : { ...rest, status: "locked", rules: s.settings };
};
function Billback({ ctx }) {
  const { state, can, names, locked, month } = ctx;
  const c = ctx.cm;
  const [open, setOpen] = useState(null);
  const [q, setQ] = useState("");
  const [file, setFile] = useState(null);
  const [hide, setHide] = useState(true);
  const edit = can.billback && !locked,
    t = c.tot;
  const list = c.props.filter(
    (P) =>
      (!hide || Math.abs(P.gross) > 0.004 || Math.abs(P.adj) > 0.004 || P.flags.length) &&
      (!q || P.prop.name.toLowerCase().includes(q.toLowerCase())),
  );
  const setPeriod = (fn, action, detail) =>
    ctx.update(
      (s) => {
        const p = s.periods[month] || { status: "open", adjustments: [], invoices: {} };
        return { ...s, periods: { ...s.periods, [month]: fn(p, s) } };
      },
      action,
      detail,
    );
  const doExport = () => {
    saveFile("Monarch-billbacks-" + month + ".csv", OM.toCSV(OM.exportLines(state, c)), setFile);
    // re-exporting a locked month, or exporting from a view-only role, does not change the record
    if (!edit) return;
    setPeriod(
      (p) => ({ ...p, exported: { by: ctx.who.name, at: new Date().toISOString(), total: OM.r2(c.tot.total) } }),
      "Exported billbacks",
      OM.monthName(month) + ": " + money(c.tot.total),
    );
  };
  if (!c.weeks.length) return React.createElement(Empty, { ctx });
  const openItems =
    c.rows.filter((r) => r.missing && (r.ot || r.sick || r.vac || r.holHrs)).length + c.lines.filter((L) => L.flag === "Needs rate").length;
  return React.createElement(
    "div",
    { className: "flex flex-col h-full min-h-0" },
    React.createElement(
      "div",
      { className: "flex flex-wrap gap-2 mb-2" },
      React.createElement(Stat, { label: "Overtime", value: money(t.ot), sub: t.otHrs.toFixed(1) + " hrs" }),
      React.createElement(Stat, { label: "Sick", value: money(t.sick) }),
      React.createElement(Stat, { label: "Vacation", value: money(t.vac) }),
      React.createElement(Stat, { label: "Holiday", value: money(t.hol), sub: t.holHrs.toFixed(1) + " hrs worked" }),
      React.createElement(Stat, { label: "Emergency", value: money(t.emerg) }),
      React.createElement(Stat, { label: "Budget overage", value: money(t.over), sub: t.overHrs.toFixed(1) + " hrs" }),
      React.createElement(Stat, { label: "Not billed", value: money(t.excl), sub: "By property terms" }),
      React.createElement(Stat, { label: "Adjustments", value: money(t.adj) }),
      React.createElement(Stat, {
        label: "Total to invoice",
        value: money(t.total),
        tone: "under",
        sub: OM.monthName(month) + ", " + c.nW + " weeks",
      }),
    ),
    React.createElement(
      Bar,
      {
        right: React.createElement(
          React.Fragment,
          null,
          locked && React.createElement(ReadOnly, { why: "period locked" }),
          !can.billback && React.createElement(ReadOnly, { why: "only the Property Accountant or Controller can change billbacks" }),
          openItems > 0 &&
            React.createElement(
              Pill,
              { tone: "warn", title: "Rows with no pay rate and overage lines with no rate bill at $0 until fixed" },
              openItems,
              " open items bill at $0",
            ),
          React.createElement(
            "button",
            {
              className: "btn",
              disabled: !can.billback || (locked && !ctx.can.master),
              onClick: () =>
                setPeriod((p, s) => lockPeriod(p, s, locked), locked ? "Unlocked period" : "Locked period", OM.monthName(month)),
            },
            React.createElement(Icon, { n: locked ? "Unlock" : "Lock" }),
            locked ? "Unlock month" : "Lock month",
          ),
          React.createElement(
            "button",
            { id: "bb-export", className: "btn-p", onClick: doExport },
            React.createElement(Icon, { n: "Download" }),
            "Export to CSV",
          ),
        ),
      },
      React.createElement(Search, { id: "bb-q", value: q, onChange: setQ, placeholder: "Find a property" }),
      React.createElement(
        "label",
        { className: "flex items-center gap-1" },
        React.createElement("input", { id: "bb-hide", type: "checkbox", checked: hide, onChange: (e) => setHide(e.target.checked) }),
        "Hide properties with nothing to bill",
      ),
      ctx.week && React.createElement("span", { className: "text-mute" }, "Billing is monthly: all ", c.nW, " loaded weeks are included."),
    ),
    React.createElement(
      "div",
      { className: "grid-wrap" },
      React.createElement(
        "table",
        { className: "tbl" },
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("th", { style: { width: 22 } }),
            React.createElement("th", null, "Property"),
            React.createElement("th", { className: "n" }, "Over hrs"),
            React.createElement("th", { className: "n" }, "Budget overage"),
            React.createElement("th", { className: "n" }, "Overtime"),
            React.createElement("th", { className: "n" }, "Sick"),
            React.createElement("th", { className: "n" }, "Vacation"),
            React.createElement("th", { className: "n" }, "Holiday"),
            React.createElement("th", { className: "n" }, "Emergency"),
            React.createElement("th", { className: "n" }, "Not billed"),
            React.createElement("th", { className: "n" }, "Adjustments"),
            React.createElement("th", { className: "n" }, "Total to invoice"),
            React.createElement("th", null, "Invoice no."),
            React.createElement("th", null, "Flags"),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          list.map((P) =>
            React.createElement(
              React.Fragment,
              { key: P.propId },
              React.createElement(
                "tr",
                { className: "row cursor-pointer", onClick: () => setOpen(open === P.propId ? null : P.propId) },
                React.createElement(
                  "td",
                  null,
                  React.createElement(Icon, { n: open === P.propId ? "ChevronDown" : "ChevronRight", s: 13, className: "text-mute" }),
                ),
                React.createElement("td", { className: "font-semibold whitespace-nowrap" }, P.prop.name),
                React.createElement("td", { className: "n" }, hrs(P.overHrs)),
                React.createElement("td", { className: "n" }, moneyZ(P.over)),
                React.createElement("td", { className: "n" }, moneyZ(P.ot)),
                React.createElement("td", { className: "n" }, moneyZ(P.sick)),
                React.createElement("td", { className: "n" }, moneyZ(P.vac)),
                React.createElement("td", { className: "n", title: P.holHrs ? P.holHrs + " hrs worked on a holiday" : "" }, moneyZ(P.hol)),
                React.createElement("td", { className: "n" }, moneyZ(P.emerg)),
                React.createElement("td", { className: "n", title: P.exclWhy }, moneyZ(P.excl)),
                React.createElement("td", { className: "n" }, moneyZ(P.adj)),
                React.createElement(
                  "td",
                  { className: "n font-semibold" },
                  Math.abs(P.total) < 0.005
                    ? moneyZ(0)
                    : React.createElement("span", { className: P.total > 0 ? "" : "text-over" }, money(P.total)),
                ),
                React.createElement(
                  "td",
                  { onClick: (e) => e.stopPropagation(), style: { width: 96 } },
                  React.createElement(Edit, {
                    value: P.invoice.no || "",
                    disabled: !edit,
                    placeholder: "-",
                    onCommit: (v) =>
                      setPeriod(
                        (p) => ({ ...p, invoices: { ...p.invoices, [P.propId]: { ...(p.invoices || {})[P.propId], no: v } } }),
                        "Set invoice number",
                        P.prop.name + ": " + v,
                      ),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(
                    "div",
                    { className: "flex flex-wrap gap-1" },
                    P.exclWhy && React.createElement(Pill, { tone: "mute" }, P.exclWhy),
                    P.reclass > 0 && React.createElement(Pill, { tone: "accent" }, money(P.reclass), " re-classed to claim"),
                    P.flags.filter((f) => f !== "No hours logged").map((f, i) => React.createElement(Pill, { key: i, tone: "warn" }, f)),
                  ),
                ),
              ),
              open === P.propId &&
                React.createElement(
                  "tr",
                  null,
                  React.createElement(
                    "td",
                    { colSpan: 14, className: "!p-0" },
                    React.createElement(BillDetail, { P, ctx, edit, setPeriod }),
                  ),
                ),
            ),
          ),
        ),
        React.createElement(
          "tfoot",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("td", null),
            React.createElement("td", null, "Total"),
            React.createElement("td", { className: "n" }, hrs(t.overHrs)),
            React.createElement("td", { className: "n" }, money(t.over)),
            React.createElement("td", { className: "n" }, money(t.ot)),
            React.createElement("td", { className: "n" }, money(t.sick)),
            React.createElement("td", { className: "n" }, money(t.vac)),
            React.createElement("td", { className: "n" }, money(t.hol)),
            React.createElement("td", { className: "n" }, money(t.emerg)),
            React.createElement("td", { className: "n" }, money(t.excl)),
            React.createElement("td", { className: "n" }, money(t.adj)),
            React.createElement("td", { className: "n" }, money(t.total)),
            React.createElement("td", null),
            React.createElement("td", null),
          ),
        ),
      ),
    ),
    file && React.createElement(CopyModal, { file, onClose: () => setFile(null) }),
  );
}
function BillDetail({ P, ctx, edit, setPeriod }) {
  const { state, names } = ctx;
  const S = state.settings;
  const [f, setF] = useState({ type: "credit", amount: "", claim: "", reason: "" });
  const setLine = (L, patch, what) =>
    ctx.update(
      (s) => ({ ...s, budgetLines: s.budgetLines.map((b) => (b.id === L.line.id ? withPrior(b, patch, LINE_KEYS, ctx.lockedUntil) : b)) }),
      "Changed billback terms",
      P.prop.name + " " + L.position + ": " + what,
    );
  const empOpts = [["", "Choose employee"]].concat(
    state.employees
      .filter((e) => e.rate != null)
      .map((e) => [e.id, e.name + " (" + money(+e.rate) + ")"])
      .sort((a, b) => a[1].localeCompare(b[1])),
  );
  const amt = parseFloat(String(f.amount).replace(/[$,]/g, "")),
    okAdj = isFinite(amt) && amt !== 0 && f.reason.trim() && (f.type !== "reclass" || f.claim.trim());
  const add = () => {
    const signed = OM.r2(Math.abs(amt) * OM.ADJ[f.type].sign * (f.type === "manual" && amt < 0 ? -1 : 1));
    setPeriod(
      (p) => ({
        ...p,
        adjustments: (p.adjustments || []).concat({
          id: OM.uid("a"),
          propId: P.propId,
          type: f.type,
          amount: signed,
          claim: f.claim.trim(),
          reason: f.reason.trim(),
          by: ctx.who.name,
          at: new Date().toISOString(),
        }),
      }),
      "Added billing adjustment",
      P.prop.name + ": " + OM.ADJ[f.type].label + " " + money(signed) + (f.claim ? " claim " + f.claim : "") + ". " + f.reason,
    );
    setF({ type: f.type, amount: "", claim: "", reason: "" });
  };
  const ls2 = P.lines.filter((L) => L.line && (L.budget > 0 || L.actual > 0 || L.over > 0));
  return React.createElement(
    "div",
    {
      className: "bg-bg border-b border-line px-3 py-2 grid gap-3",
      style: { gridTemplateColumns: "minmax(520px, 3fr) minmax(380px, 2fr)" },
    },
    React.createElement(
      "div",
      null,
      React.createElement(
        "div",
        { className: "text-xxs uppercase tracking-wide text-mute font-semibold mb-1" },
        "Budget overage: over-budget hours x rate",
        " ",
        React.createElement(
          "span",
          { className: "normal-case font-normal" },
          "(hourly lines x ",
          S.burden,
          " burden x ",
          S.markup,
          " markup; flat lines bill the flat rate)",
        ),
      ),
      React.createElement(
        "table",
        { className: "tbl bg-panel border border-line rounded" },
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("th", null, "Position"),
            React.createElement("th", { className: "n" }, "Budget"),
            React.createElement("th", { className: "n" }, "Actual"),
            React.createElement("th", { className: "n" }, "Over"),
            React.createElement("th", null, "Rate basis"),
            React.createElement("th", null, "Rate source"),
            React.createElement("th", { className: "n" }, "Rate"),
            React.createElement("th", null, "Bill?"),
            React.createElement("th", { className: "n" }, "Bill"),
            React.createElement("th", null),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          ls2.map((L) =>
            React.createElement(
              "tr",
              { key: L.key },
              React.createElement("td", null, L.position),
              React.createElement("td", { className: "n" }, hrs(L.budget)),
              React.createElement("td", { className: "n" }, hrs(L.actual)),
              React.createElement(
                "td",
                { className: "n" },
                L.over > 0 ? React.createElement("span", { className: "text-over font-semibold" }, L.over.toFixed(2)) : hrs(0),
              ),
              React.createElement(
                "td",
                null,
                React.createElement(Sel, {
                  className: "!w-32",
                  disabled: !edit,
                  value: L.line.rateMode,
                  onChange: (v) => setLine(L, { rateMode: v }, "rate basis " + v),
                  options: [
                    ["none", "Not set"],
                    ["employee", "Named employee"],
                    ["avg", "Average of staff"],
                    ["flat", "Flat rate"],
                  ],
                }),
              ),
              React.createElement(
                "td",
                null,
                L.line.rateMode === "employee"
                  ? React.createElement(Sel, {
                      className: "!w-44",
                      disabled: !edit,
                      value: L.line.rateEmpId,
                      onChange: (v) => setLine(L, { rateEmpId: v }, "rate from " + names.emp(v)),
                      options: empOpts,
                    })
                  : L.line.rateMode === "flat"
                    ? React.createElement(Edit, {
                        num: true,
                        nullable: true,
                        width: 70,
                        disabled: !edit,
                        value: L.line.flatRate,
                        onCommit: (v) => setLine(L, { flatRate: v }, "flat rate " + v),
                      })
                    : L.line.rateMode === "avg"
                      ? React.createElement("span", { className: "text-mute" }, "Hours-weighted pay rate")
                      : React.createElement("span", { className: "text-mute" }, "-"),
              ),
              React.createElement(
                "td",
                { className: "n" },
                L.rate == null ? React.createElement("span", { className: "text-mute" }, "-") : money(L.rate),
              ),
              React.createElement(
                "td",
                null,
                React.createElement("input", {
                  type: "checkbox",
                  "aria-label": "Billable",
                  checked: L.billable,
                  disabled: !edit,
                  onChange: (e) => setLine(L, { billable: e.target.checked }, e.target.checked ? "billable" : "not billable"),
                }),
              ),
              React.createElement("td", { className: "n font-semibold" }, moneyZ(L.bill)),
              React.createElement(
                "td",
                null,
                L.flag && React.createElement(Pill, { tone: "warn" }, L.flag),
                React.createElement("span", { className: "text-mute ml-1", title: L.line.note }, (L.line.note || "").slice(0, 38)),
              ),
            ),
          ),
          P.lines
            .filter((L) => !L.line && L.actual > 0)
            .map((L) =>
              React.createElement(
                "tr",
                { key: L.key },
                React.createElement("td", null, L.position),
                React.createElement("td", { className: "n" }, hrs(0)),
                React.createElement("td", { className: "n" }, hrs(L.actual)),
                React.createElement("td", { className: "n" }, L.over.toFixed(2)),
                React.createElement(
                  "td",
                  { colSpan: 5, className: "text-mute" },
                  "No budget line for this position. Add one under Properties to bill it.",
                ),
                React.createElement("td", null, React.createElement(Pill, { tone: "warn" }, "No budget line")),
              ),
            ),
          !ls2.length &&
            !P.lines.some((L) => !L.line && L.actual > 0) &&
            React.createElement(
              "tr",
              null,
              React.createElement("td", { colSpan: 10, className: "text-mute" }, "No budget lines with hours."),
            ),
        ),
      ),
      React.createElement(
        "div",
        { className: "text-mute mt-1" },
        "Bill-backs: overtime = hrs x (rate + supplement) x ",
        S.otMult,
        " x ",
        S.billMult,
        ". Sick and vacation = hrs x rate x ",
        S.billMult,
        ".",
        P.exclWhy ? " " + P.exclWhy + "." : "",
      ),
    ),
    React.createElement(
      "div",
      null,
      React.createElement(
        "div",
        { className: "text-xxs uppercase tracking-wide text-mute font-semibold mb-1" },
        "Adjustments, credits and re-classes",
      ),
      React.createElement(
        "table",
        { className: "tbl bg-panel border border-line rounded" },
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("th", null, "Type"),
            React.createElement("th", { className: "n" }, "Amount"),
            React.createElement("th", null, "Claim code"),
            React.createElement("th", null, "Reason"),
            React.createElement("th", null, "By"),
            React.createElement("th", null),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          P.adjustments.map((a) =>
            React.createElement(
              "tr",
              { key: a.id },
              React.createElement("td", null, (OM.ADJ[a.type] || {}).label || a.type),
              React.createElement("td", { className: "n" }, money(+a.amount)),
              React.createElement("td", null, a.claim),
              React.createElement("td", null, a.reason),
              React.createElement("td", { className: "text-mute" }, a.by),
              React.createElement(
                "td",
                { className: "n" },
                edit &&
                  React.createElement(
                    "button",
                    {
                      className: "btn !py-0.5",
                      "aria-label": "Remove adjustment",
                      onClick: () =>
                        setPeriod(
                          (p) => ({ ...p, adjustments: p.adjustments.filter((x) => x.id !== a.id) }),
                          "Removed billing adjustment",
                          P.prop.name + ": " + money(+a.amount) + " " + a.reason,
                        ),
                    },
                    React.createElement(Icon, { n: "Trash2", s: 12 }),
                  ),
              ),
            ),
          ),
          !P.adjustments.length &&
            React.createElement("tr", null, React.createElement("td", { colSpan: 6, className: "text-mute" }, "None.")),
        ),
      ),
      edit &&
        React.createElement(
          "div",
          { className: "grid gap-1.5 mt-1.5 items-end", style: { gridTemplateColumns: "150px 90px 110px 1fr auto" } },
          React.createElement(
            "label",
            { className: "flex flex-col" },
            "Type",
            React.createElement(Sel, {
              id: "adj-type-" + P.propId,
              className: "inp",
              value: f.type,
              onChange: (v) => setF({ ...f, type: v }),
              options: Object.keys(OM.ADJ).map((k) => [k, OM.ADJ[k].label]),
            }),
          ),
          React.createElement(
            "label",
            { className: "flex flex-col" },
            "Amount",
            React.createElement("input", {
              id: "adj-amt-" + P.propId,
              className: "inp text-right",
              inputMode: "decimal",
              value: f.amount,
              onChange: (e) => setF({ ...f, amount: e.target.value }),
              placeholder: "0.00",
            }),
          ),
          React.createElement(
            "label",
            { className: "flex flex-col" },
            "Claim code",
            React.createElement("input", {
              id: "adj-claim-" + P.propId,
              className: "inp",
              value: f.claim,
              onChange: (e) => setF({ ...f, claim: e.target.value }),
              placeholder: f.type === "reclass" ? "Required" : "Optional",
            }),
          ),
          React.createElement(
            "label",
            { className: "flex flex-col" },
            "Reason",
            React.createElement("input", {
              id: "adj-why-" + P.propId,
              className: "inp",
              value: f.reason,
              onChange: (e) => setF({ ...f, reason: e.target.value }),
              placeholder: "e.g. Emergency flood repair, unit 4B",
            }),
          ),
          React.createElement(
            "button",
            { id: "adj-add-" + P.propId, className: "btn-p", disabled: !okAdj, onClick: add },
            React.createElement(Icon, { n: "Plus" }),
            "Add",
          ),
        ),
      React.createElement(
        "div",
        { className: "text-mute mt-1" },
        f.type === "reclass"
          ? "Takes the amount off this invoice and exports it on its own line under the claim code."
          : f.type === "credit" || f.type === "unbillable"
            ? "Reduces the invoice by the amount entered."
            : f.type === "manual"
              ? "Adds the amount. Enter a negative number to reduce the invoice."
              : "Adds the amount to this invoice.",
      ),
    ),
  );
}
function Properties({ ctx }) {
  const { state, can, names } = ctx;
  const edit = can.master;
  const [open, setOpen] = useState(null);
  const [q, setQ] = useState("");
  const [alias, setAlias] = useState("");
  const used = useMemo(() => {
    const u = new Set();
    for (const w of Object.keys(state.weeks)) for (const r of state.weeks[w].rows) u.add(r.propId);
    return u;
  }, [state.weeks]);
  const setP = (p, patch, what) =>
    ctx.update(
      (s) => ({ ...s, properties: s.properties.map((x) => (x.id === p.id ? { ...x, ...patch, setup: false } : x)) }),
      "Changed property",
      p.name + ": " + what,
    );
  const setL = (b, patch, what) =>
    ctx.update(
      (s) => ({ ...s, budgetLines: s.budgetLines.map((x) => (x.id === b.id ? withPrior(x, patch, LINE_KEYS, ctx.lockedUntil) : x)) }),
      "Changed budget line",
      names.prop(b.propId) + " " + b.position + ": " + what,
    );
  const list = state.properties
    .filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()) || (p.code || "").toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, void 0, { numeric: true }));
  const empOpts = [["", "Choose employee"]].concat(state.employees.map((e) => [e.id, e.name]).sort((a, b) => a[1].localeCompare(b[1])));
  const addProp = () => {
    const id = OM.uid("p");
    ctx.update(
      (s) => ({
        ...s,
        properties: s.properties.concat({
          id,
          code: "",
          name: "New property",
          union: "",
          billSickVac: true,
          internal: false,
          active: true,
          note: "",
          setup: true,
        }),
      }),
      "Added property",
      "New property",
    );
    setOpen(id);
    setQ("");
  };
  return React.createElement(
    "div",
    { className: "flex flex-col h-full min-h-0" },
    React.createElement(
      Bar,
      {
        right: React.createElement(
          React.Fragment,
          null,
          !edit && React.createElement(ReadOnly, { why: "only the Controller can change baselines" }),
          React.createElement(
            "button",
            { id: "prop-add", className: "btn-p", disabled: !edit, onClick: addProp },
            React.createElement(Icon, { n: "Plus" }),
            "Add property",
          ),
        ),
      },
      React.createElement(Search, { id: "prop-q", value: q, onChange: setQ, placeholder: "Name or code" }),
      React.createElement(
        "span",
        { className: "text-mute" },
        list.length,
        " properties. Open a row for its budgeted hours by position, billing rates and Timesheets site names.",
      ),
    ),
    React.createElement(
      "div",
      { className: "grid-wrap" },
      React.createElement(
        "table",
        { className: "tbl" },
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("th", { style: { width: 22 } }),
            React.createElement("th", { style: { width: 90 } }, "Code"),
            React.createElement("th", null, "Property name"),
            React.createElement("th", null, "Union / prevailing wage"),
            React.createElement("th", { className: "n" }, "Weekly budget hrs"),
            React.createElement("th", { className: "n" }, "Lines"),
            React.createElement("th", null, "Bill sick and vacation"),
            React.createElement("th", null, "Internal (never billed)"),
            React.createElement("th", null, "Active"),
            React.createElement("th", null, "Notes"),
            React.createElement("th", { className: "n" }, "Delete"),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          list.map((p) => {
            const lines = state.budgetLines.filter((b) => b.propId === p.id);
            const isOpen = open === p.id;
            const sites = Object.keys(state.siteAliases).filter((k) => state.siteAliases[k] === p.id && k !== OM.norm(p.name));
            return React.createElement(
              React.Fragment,
              { key: p.id },
              React.createElement(
                "tr",
                { className: "row" },
                React.createElement(
                  "td",
                  { className: "cursor-pointer", onClick: () => setOpen(isOpen ? null : p.id) },
                  React.createElement(Icon, { n: isOpen ? "ChevronDown" : "ChevronRight", s: 13, className: "text-mute" }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(Edit, {
                    value: p.code,
                    disabled: !edit,
                    placeholder: "Code",
                    onCommit: (v) => setP(p, { code: v }, "code " + v),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(Edit, {
                    className: "font-semibold",
                    value: p.name,
                    disabled: !edit,
                    onCommit: (v) => v && setP(p, { name: v }, "renamed to " + v),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(Sel, {
                    className: "!w-44",
                    disabled: !edit,
                    value: p.union || "Not set",
                    onChange: (v) => setP(p, { union: v === "Not set" ? "" : v }, "status " + v),
                    options: UNION,
                  }),
                ),
                React.createElement("td", { className: "n" }, hrs(lines.reduce((a, b) => a + (+b.weekly || 0), 0))),
                React.createElement("td", { className: "n" }, lines.length),
                React.createElement(
                  "td",
                  null,
                  React.createElement("input", {
                    type: "checkbox",
                    "aria-label": "Bill sick and vacation",
                    disabled: !edit,
                    checked: p.billSickVac !== false,
                    onChange: (e) =>
                      setP(p, { billSickVac: e.target.checked }, "bill sick and vacation " + (e.target.checked ? "on" : "off")),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement("input", {
                    type: "checkbox",
                    "aria-label": "Internal",
                    disabled: !edit,
                    checked: !!p.internal,
                    onChange: (e) => setP(p, { internal: e.target.checked }, "internal " + (e.target.checked ? "on" : "off")),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement("input", {
                    type: "checkbox",
                    "aria-label": "Active",
                    disabled: !edit,
                    checked: p.active !== false,
                    onChange: (e) => setP(p, { active: e.target.checked }, e.target.checked ? "activated" : "deactivated"),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(
                    "div",
                    { className: "flex items-center gap-1" },
                    p.setup && React.createElement(Pill, { tone: "warn" }, "Needs setup"),
                    React.createElement(Edit, {
                      value: p.note,
                      disabled: !edit,
                      placeholder: "-",
                      onCommit: (v) => setP(p, { note: v }, "note"),
                    }),
                  ),
                ),
                React.createElement(
                  "td",
                  { className: "n whitespace-nowrap" },
                  used.has(p.id)
                    ? React.createElement(
                        "span",
                        {
                          className: "text-mute",
                          title:
                            "This property has timesheet hours on file, so it cannot be deleted without losing that history. Untick Active to retire it.",
                        },
                        "In use",
                      )
                    : edit &&
                        React.createElement(
                          "button",
                          {
                            className: "btn !py-0.5",
                            title: "Delete property (no timesheet hours on file)",
                            onClick: () =>
                              ctx.confirm("Remove " + p.name + "?", "Its budget lines are removed too.", () =>
                                ctx.update(
                                  (s) => {
                                    const a = { ...s.siteAliases };
                                    for (const k of Object.keys(a)) if (a[k] === p.id) delete a[k];
                                    return {
                                      ...s,
                                      properties: s.properties.filter((x) => x.id !== p.id),
                                      budgetLines: s.budgetLines.filter((b) => b.propId !== p.id),
                                      siteAliases: a,
                                    };
                                  },
                                  "Removed property",
                                  p.name,
                                ),
                              ),
                          },
                          React.createElement(Icon, { n: "Trash2", s: 12 }),
                        ),
                ),
              ),
              isOpen &&
                React.createElement(
                  "tr",
                  null,
                  React.createElement(
                    "td",
                    { colSpan: 11, className: "!p-0" },
                    React.createElement(
                      "div",
                      { className: "bg-bg border-b border-line px-3 py-2" },
                      React.createElement(
                        "div",
                        { className: "text-xxs uppercase tracking-wide text-mute font-semibold mb-1" },
                        "Budgeted hours and billback rate by position",
                      ),
                      React.createElement(
                        "table",
                        { className: "tbl bg-panel border border-line rounded" },
                        React.createElement(
                          "thead",
                          null,
                          React.createElement(
                            "tr",
                            null,
                            React.createElement("th", null, "Position"),
                            React.createElement("th", { className: "n" }, "Weekly budget hrs"),
                            React.createElement("th", null, "Overage rate basis"),
                            React.createElement("th", null, "Rate used"),
                            React.createElement("th", null, "Billable"),
                            React.createElement("th", null, "Note"),
                            React.createElement("th", null),
                          ),
                        ),
                        React.createElement(
                          "tbody",
                          null,
                          lines.map((b) =>
                            React.createElement(
                              "tr",
                              { key: b.id },
                              React.createElement(
                                "td",
                                null,
                                React.createElement(Sel, {
                                  className: "!w-40",
                                  disabled: !edit,
                                  value: b.position,
                                  onChange: (v) => setL(b, { position: v }, "position " + v),
                                  options: POSITIONS.includes(b.position) ? POSITIONS : [b.position].concat(POSITIONS),
                                }),
                              ),
                              React.createElement(
                                "td",
                                { className: "n", style: { width: 120 } },
                                React.createElement(Edit, {
                                  num: true,
                                  disabled: !edit,
                                  value: b.weekly,
                                  placeholder: "0",
                                  onCommit: (v) => setL(b, { weekly: Math.max(0, v) }, "weekly budget " + b.weekly + " to " + v),
                                }),
                              ),
                              React.createElement(
                                "td",
                                null,
                                React.createElement(Sel, {
                                  className: "!w-36",
                                  disabled: !edit,
                                  value: b.rateMode,
                                  onChange: (v) => setL(b, { rateMode: v }, "rate basis " + v),
                                  options: [
                                    ["none", "Not set"],
                                    ["employee", "Named employee"],
                                    ["avg", "Average of staff"],
                                    ["flat", "Flat rate"],
                                  ],
                                }),
                              ),
                              React.createElement(
                                "td",
                                null,
                                b.rateMode === "employee"
                                  ? React.createElement(Sel, {
                                      className: "!w-44",
                                      disabled: !edit,
                                      value: b.rateEmpId,
                                      onChange: (v) => setL(b, { rateEmpId: v }, "rate from " + names.emp(v)),
                                      options: empOpts,
                                    })
                                  : b.rateMode === "flat"
                                    ? React.createElement(
                                        "span",
                                        { className: "flex items-center gap-1" },
                                        "$",
                                        React.createElement(Edit, {
                                          num: true,
                                          nullable: true,
                                          width: 70,
                                          disabled: !edit,
                                          value: b.flatRate,
                                          placeholder: "0.00",
                                          onCommit: (v) => setL(b, { flatRate: v }, "flat rate " + v),
                                        }),
                                        "per hour",
                                      )
                                    : b.rateMode === "avg"
                                      ? React.createElement(
                                          "span",
                                          { className: "text-mute" },
                                          "Average pay rate of whoever worked the line",
                                        )
                                      : React.createElement(
                                          "span",
                                          { className: "text-warn" },
                                          "Pick a basis to bill overage on this line",
                                        ),
                              ),
                              React.createElement(
                                "td",
                                null,
                                React.createElement("input", {
                                  type: "checkbox",
                                  "aria-label": "Billable",
                                  disabled: !edit,
                                  checked: b.billable !== false,
                                  onChange: (e) => setL(b, { billable: e.target.checked }, e.target.checked ? "billable" : "not billable"),
                                }),
                              ),
                              React.createElement(
                                "td",
                                null,
                                React.createElement(Edit, {
                                  value: b.note,
                                  disabled: !edit,
                                  placeholder: "-",
                                  onCommit: (v) => setL(b, { note: v }, "note"),
                                }),
                              ),
                              React.createElement(
                                "td",
                                { className: "n" },
                                edit &&
                                  React.createElement(
                                    "button",
                                    {
                                      className: "btn !py-0.5",
                                      "aria-label": "Remove line",
                                      onClick: () =>
                                        ctx.update(
                                          (s) => ({ ...s, budgetLines: s.budgetLines.filter((x) => x.id !== b.id) }),
                                          "Removed budget line",
                                          p.name + " " + b.position,
                                        ),
                                    },
                                    React.createElement(Icon, { n: "Trash2", s: 12 }),
                                  ),
                              ),
                            ),
                          ),
                          !lines.length &&
                            React.createElement(
                              "tr",
                              null,
                              React.createElement(
                                "td",
                                { colSpan: 7, className: "text-mute" },
                                "No budget lines yet. Hours logged here show as having no budget and are not billed.",
                              ),
                            ),
                        ),
                      ),
                      React.createElement(
                        "p",
                        { className: "text-mute mt-1" },
                        "Rate basis prices the hours over budget. Named employee uses one person's pay rate (how the September workbook did it), Average of staff uses the pay rates of whoever worked the line, and Flat rate bills a fixed amount per hour with no burden or markup.",
                      ),
                      React.createElement(
                        "div",
                        { className: "flex flex-wrap items-center gap-2 mt-1.5" },
                        edit &&
                          React.createElement(
                            "button",
                            {
                              className: "btn",
                              onClick: () =>
                                ctx.update(
                                  (s) => ({
                                    ...s,
                                    budgetLines: s.budgetLines.concat({
                                      id: OM.uid("b"),
                                      propId: p.id,
                                      position: POSITIONS.find((x) => !lines.some((b) => b.position === x)) || "Super",
                                      weekly: 0,
                                      rateMode: "avg",
                                      flatRate: null,
                                      rateEmpId: "",
                                      billable: true,
                                      note: "",
                                    }),
                                  }),
                                  "Added budget line",
                                  p.name,
                                ),
                            },
                            React.createElement(Icon, { n: "Plus" }),
                            "Add position",
                          ),
                        React.createElement("span", { className: "text-mute ml-2" }, "Timesheets site names posting here:"),
                        sites.map((k) =>
                          React.createElement(
                            Pill,
                            { key: k, tone: "accent" },
                            k,
                            edit &&
                              React.createElement(
                                "button",
                                {
                                  "aria-label": "Remove " + k,
                                  className: "ml-0.5",
                                  onClick: () =>
                                    ctx.update(
                                      (s) => {
                                        const a = { ...s.siteAliases };
                                        delete a[k];
                                        return { ...s, siteAliases: a };
                                      },
                                      "Removed site name",
                                      p.name + ": " + k,
                                    ),
                                },
                                React.createElement(Icon, { n: "X", s: 10 }),
                              ),
                          ),
                        ),
                        !sites.length && React.createElement("span", { className: "text-mute" }, "only its own name"),
                        edit &&
                          React.createElement(
                            "form",
                            {
                              className: "flex gap-1",
                              onSubmit: (e) => {
                                e.preventDefault();
                                const k = OM.norm(alias);
                                if (k) {
                                  ctx.update(
                                    (s) => ({ ...s, siteAliases: { ...s.siteAliases, [k]: p.id } }),
                                    "Added site name",
                                    p.name + ": " + alias,
                                  );
                                  setAlias("");
                                }
                              },
                            },
                            React.createElement("input", {
                              id: "alias-" + p.id,
                              className: "inp w-44",
                              value: alias,
                              onChange: (e) => setAlias(e.target.value),
                              placeholder: "Add a site name",
                            }),
                            React.createElement("button", { className: "btn", type: "submit" }, "Add"),
                          ),
                      ),
                    ),
                  ),
                ),
            );
          }),
        ),
      ),
    ),
  );
}
function Employees({ ctx }) {
  const { state, can, names } = ctx;
  const edit = can.staff;
  const [q, setQ] = useState("");
  const [only, setOnly] = useState("");
  const [open, setOpen] = useState(null);
  const [imp, setImp] = useState(null);
  const [err, setErr] = useState("");
  const [file, setFile] = useState(null);
  const fref = useRef(null);
  const propOpts = [["", "Not set"]].concat(
    state.properties.map((p) => [p.id, p.name]).sort((a, b) => a[1].localeCompare(b[1], void 0, { numeric: true })),
  );
  const setE = (e, patch, what) =>
    ctx.update(
      (s) => ({ ...s, employees: s.employees.map((x) => (x.id === e.id ? withPrior(x, patch, RATE_KEYS, ctx.lockedUntil) : x)) }),
      "Changed employee",
      e.name + ": " + what,
    );
  const list = state.employees
    .filter(
      (e) =>
        (!only || (only === "norate" ? e.rate == null : only === "review" ? e.review : only === "inactive" ? e.active === false : true)) &&
        (only === "inactive" || e.active !== false) &&
        (!q || (e.name + " " + (e.num || "") + " " + (e.aliases || []).join(" ")).toLowerCase().includes(q.toLowerCase())),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const noRate = state.employees.filter((e) => e.rate == null && e.active !== false).length;
  const readList = async (f) => {
    setErr("");
    try {
      setImp({ ...OM.parseRateList(state, await f.text()), name: f.name });
    } catch (e) {
      setErr(e.message);
    }
  };
  const fld = { rate: "rate", supp: "supplement", homePos: "position", homeProp: "home property", active: "active", num: "employee #" };
  return React.createElement(
    "div",
    { className: "flex flex-col h-full min-h-0" },
    React.createElement(
      Bar,
      {
        right: React.createElement(
          React.Fragment,
          null,
          !edit && React.createElement(ReadOnly, { why: "only the Clerk or Controller can change employees" }),
          React.createElement(
            "button",
            { className: "btn", onClick: () => saveFile("Monarch-pay-rates.csv", OM.rateListCSV(state), setFile) },
            React.createElement(Icon, { n: "Download" }),
            "Export list",
          ),
          React.createElement("input", {
            ref: fref,
            id: "rate-file",
            type: "file",
            accept: ".csv,text/csv",
            className: "hidden",
            onChange: (e) => {
              if (e.target.files[0]) readList(e.target.files[0]);
              e.target.value = "";
            },
          }),
          React.createElement(
            "button",
            { className: "btn", disabled: !edit, onClick: () => fref.current.click() },
            React.createElement(Icon, { n: "Upload" }),
            "Import updated list",
          ),
          React.createElement(
            "button",
            {
              id: "emp-add",
              className: "btn-p",
              disabled: !edit,
              onClick: () => {
                const id = OM.uid("e");
                ctx.update(
                  (s) => ({
                    ...s,
                    employees: s.employees.concat({
                      id,
                      num: "",
                      name: "New employee",
                      aliases: [],
                      homeProp: "",
                      homePos: "",
                      assigned: [],
                      sitePos: {},
                      rate: null,
                      supp: 0,
                      active: true,
                      review: true,
                    }),
                  }),
                  "Added employee",
                  "New employee",
                );
                setQ("New employee");
                setOpen(id);
              },
            },
            React.createElement(Icon, { n: "Plus" }),
            "Add employee",
          ),
        ),
      },
      React.createElement(Search, { id: "emp-q", value: q, onChange: setQ, placeholder: "Name or employee #" }),
      React.createElement(Sel, {
        id: "emp-only",
        className: "!w-auto inp",
        value: only,
        onChange: setOnly,
        options: [
          ["", "Active employees"],
          ["norate", "No pay rate (" + noRate + ")"],
          ["review", "Needs review"],
          ["inactive", "Inactive"],
        ],
      }),
      React.createElement(
        "span",
        { className: "text-mute" },
        list.length,
        " shown. Rates feed overtime, sick, vacation and overage billing as soon as you change them.",
      ),
    ),
    err &&
      React.createElement(
        "div",
        { className: "mb-2 bg-overbg text-over rounded px-3 py-1.5 flex gap-2" },
        React.createElement(Icon, { n: "AlertTriangle" }),
        err,
      ),
    React.createElement(
      "div",
      { className: "grid-wrap" },
      React.createElement(
        "table",
        { className: "tbl" },
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("th", { style: { width: 22 } }),
            React.createElement("th", { style: { width: 70 } }, "Emp #"),
            React.createElement("th", null, "Name"),
            React.createElement("th", null, "Home property"),
            React.createElement("th", null, "Home position"),
            React.createElement("th", { className: "n" }, "Assigned"),
            React.createElement("th", { className: "n" }, "Hourly rate"),
            React.createElement("th", { className: "n" }, "Supplement"),
            React.createElement("th", { title: "Salaried: overtime hours are billed as regular hours" }, "Salaried"),
            React.createElement("th", null, "Active"),
            React.createElement("th", null, "Flags"),
            React.createElement("th", null),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          list.map((e) => {
            const isOpen = open === e.id;
            return React.createElement(
              React.Fragment,
              { key: e.id },
              React.createElement(
                "tr",
                { className: "row" },
                React.createElement(
                  "td",
                  { className: "cursor-pointer", onClick: () => setOpen(isOpen ? null : e.id) },
                  React.createElement(Icon, { n: isOpen ? "ChevronDown" : "ChevronRight", s: 13, className: "text-mute" }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(Edit, {
                    value: e.num,
                    disabled: !edit,
                    placeholder: "-",
                    onCommit: (v) => setE(e, { num: v }, "employee # " + v),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(Edit, {
                    className: "font-semibold",
                    value: e.name,
                    disabled: !edit,
                    onCommit: (v) => v && setE(e, { name: v }, "renamed to " + v),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(Sel, {
                    className: "!w-44",
                    disabled: !edit,
                    value: e.homeProp,
                    onChange: (v) =>
                      setE(
                        e,
                        { homeProp: v, assigned: v && !(e.assigned || []).includes(v) ? (e.assigned || []).concat(v) : e.assigned },
                        "home property " + names.prop(v),
                      ),
                    options: propOpts,
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(Sel, {
                    className: "!w-36",
                    disabled: !edit,
                    value: e.homePos,
                    onChange: (v) => setE(e, { homePos: v }, "home position " + v),
                    options: [["", "Not set"]].concat(
                      (POSITIONS.includes(e.homePos) || !e.homePos ? POSITIONS : [e.homePos].concat(POSITIONS)).map((p) => [p, p]),
                    ),
                  }),
                ),
                React.createElement(
                  "td",
                  { className: "n" },
                  (e.assigned || []).length || React.createElement("span", { className: "text-mute" }, "-"),
                ),
                React.createElement(
                  "td",
                  { className: "n", style: { width: 100 } },
                  React.createElement(Edit, {
                    num: true,
                    nullable: true,
                    disabled: !edit,
                    value: e.rate,
                    placeholder: "No rate",
                    className: e.rate == null ? "placeholder:text-warn" : "",
                    onCommit: (v) =>
                      setE(
                        e,
                        { rate: v, review: v == null ? e.review : false },
                        "rate " + (e.rate == null ? "none" : e.rate) + " to " + (v == null ? "none" : v),
                      ),
                  }),
                ),
                React.createElement(
                  "td",
                  { className: "n", style: { width: 100 } },
                  React.createElement(Edit, {
                    num: true,
                    disabled: !edit,
                    value: e.supp,
                    placeholder: "-",
                    onCommit: (v) => setE(e, { supp: v }, "supplement " + (e.supp || 0) + " to " + v),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement("input", {
                    type: "checkbox",
                    "aria-label": "Salaried",
                    disabled: !edit,
                    checked: !!e.salaried,
                    onChange: (ev) =>
                      setE(
                        e,
                        { salaried: ev.target.checked },
                        ev.target.checked ? "marked salaried (no overtime billed)" : "no longer salaried",
                      ),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement("input", {
                    type: "checkbox",
                    "aria-label": "Active",
                    disabled: !edit,
                    checked: e.active !== false,
                    onChange: (ev) => setE(e, { active: ev.target.checked }, ev.target.checked ? "activated" : "deactivated"),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(
                    "div",
                    { className: "flex flex-wrap gap-1" },
                    e.rate == null && React.createElement(Pill, { tone: "warn" }, "No rate"),
                    e.review && React.createElement(Pill, { tone: "warn" }, "Review"),
                    !e.homeProp && React.createElement(Pill, { tone: "mute" }, "No home property"),
                  ),
                ),
                React.createElement("td", { className: "text-mute" }, (e.aliases || []).length ? "also: " + e.aliases.join(", ") : ""),
              ),
              isOpen &&
                React.createElement(
                  "tr",
                  null,
                  React.createElement(
                    "td",
                    { colSpan: 12, className: "!p-0" },
                    React.createElement(EmpDetail, { e, ctx, edit, setE, propOpts }),
                  ),
                ),
            );
          }),
        ),
      ),
    ),
    imp &&
      React.createElement(
        Modal,
        {
          wide: true,
          title: "Import pay-rate list: " + imp.name,
          onClose: () => setImp(null),
          footer: React.createElement(
            React.Fragment,
            null,
            React.createElement("span", { className: "text-mute mr-auto self-center" }, imp.same, " employees unchanged."),
            React.createElement("button", { className: "btn", onClick: () => setImp(null) }, "Cancel"),
            React.createElement(
              "button",
              {
                id: "rate-apply",
                className: "btn-p",
                disabled: !imp.changes.length,
                onClick: () => {
                  ctx.update(
                    (s) => OM.applyRateList(s, imp.changes),
                    "Imported pay-rate list",
                    imp.name +
                      ": " +
                      imp.changes.filter((c) => c.type === "update").length +
                      " updated, " +
                      imp.changes.filter((c) => c.type === "new").length +
                      " added",
                  );
                  setImp(null);
                },
              },
              "Apply ",
              imp.changes.length,
              " changes",
            ),
          ),
        },
        React.createElement(
          "div",
          { className: "overflow-auto border border-line rounded", style: { maxHeight: 380 } },
          React.createElement(
            "table",
            { className: "tbl" },
            React.createElement(
              "thead",
              null,
              React.createElement(
                "tr",
                null,
                React.createElement("th", null, "Employee"),
                React.createElement("th", null, "Change"),
                React.createElement("th", null, "Details"),
              ),
            ),
            React.createElement(
              "tbody",
              null,
              imp.changes.map((c, i) =>
                React.createElement(
                  "tr",
                  { key: i },
                  React.createElement("td", null, c.name),
                  React.createElement(
                    "td",
                    null,
                    c.type === "new"
                      ? React.createElement(Pill, { tone: "accent" }, "New employee")
                      : React.createElement(Pill, { tone: "warn" }, "Update"),
                  ),
                  React.createElement(
                    "td",
                    null,
                    Object.keys(c.after)
                      .filter((k) => k !== "name")
                      .map(
                        (k) =>
                          (fld[k] || k) +
                          ": " +
                          (c.type === "update"
                            ? (k === "homeProp"
                                ? names.prop(c.before[k])
                                : c.before[k] == null || c.before[k] === ""
                                  ? "none"
                                  : c.before[k]) + " to "
                            : "") +
                          (k === "homeProp" ? names.prop(c.after[k]) : c.after[k]),
                      )
                      .join("; "),
                  ),
                ),
              ),
              !imp.changes.length &&
                React.createElement(
                  "tr",
                  null,
                  React.createElement("td", { colSpan: 3, className: "text-mute" }, "Nothing to change. The list matches what is on file."),
                ),
            ),
          ),
        ),
        React.createElement(
          "p",
          { className: "text-mute mt-2" },
          "Columns read: Employee #, Employee, Rate, Supp Rate, Position, Home Property, Status. Use Export list for a template. Employees missing from the file are left as they are.",
        ),
      ),
    file && React.createElement(CopyModal, { file, onClose: () => setFile(null) }),
  );
}
function EmpDetail({ e, ctx, edit, setE, propOpts }) {
  const { state, names } = ctx;
  const [al, setAl] = useState("");
  const [x, setX] = useState({ propId: "", position: "", reg: "", supp: "" });
  const mine = (state.rates || []).filter((r) => r.empId === e.id);
  const toggle = (pid) =>
    setE(
      e,
      { assigned: (e.assigned || []).includes(pid) ? e.assigned.filter((p) => p !== pid) : (e.assigned || []).concat(pid) },
      "assigned properties",
    );
  return React.createElement(
    "div",
    { className: "bg-bg border-b border-line px-3 py-2 grid gap-3", style: { gridTemplateColumns: "1fr 1fr" } },
    React.createElement(
      "div",
      null,
      React.createElement(
        "div",
        { className: "text-xxs uppercase tracking-wide text-mute font-semibold mb-1" },
        "Assigned properties ",
        React.createElement(
          "span",
          { className: "normal-case font-normal" },
          "(hours anywhere else are flagged in the ledger as cover work)",
        ),
      ),
      React.createElement(
        "div",
        { className: "flex flex-wrap gap-1 mb-1.5" },
        (e.assigned || []).map((pid) =>
          React.createElement(
            Pill,
            { key: pid, tone: "accent" },
            names.prop(pid),
            edit &&
              React.createElement(
                "button",
                { "aria-label": "Unassign", className: "ml-0.5", onClick: () => toggle(pid) },
                React.createElement(Icon, { n: "X", s: 10 }),
              ),
          ),
        ),
        !(e.assigned || []).length &&
          React.createElement("span", { className: "text-mute" }, "None. Their busiest property each week is treated as assigned."),
      ),
      edit &&
        React.createElement(Sel, {
          id: "assign-" + e.id,
          className: "inp !w-56",
          value: "",
          onChange: (v) => v && toggle(v),
          options: [["", "Assign another property"]].concat(propOpts.slice(1).filter((p) => !(e.assigned || []).includes(p[0]))),
        }),
      React.createElement(
        "div",
        { className: "text-xxs uppercase tracking-wide text-mute font-semibold mt-2 mb-1" },
        "Other names on timesheets",
      ),
      React.createElement(
        "div",
        { className: "flex flex-wrap gap-1 items-center" },
        (e.aliases || []).map((a) =>
          React.createElement(
            Pill,
            { key: a, tone: "mute" },
            a,
            edit &&
              React.createElement(
                "button",
                {
                  "aria-label": "Remove name",
                  className: "ml-0.5",
                  onClick: () => setE(e, { aliases: e.aliases.filter((y) => y !== a) }, "removed name " + a),
                },
                React.createElement(Icon, { n: "X", s: 10 }),
              ),
          ),
        ),
        edit &&
          React.createElement(
            "form",
            {
              className: "flex gap-1",
              onSubmit: (ev) => {
                ev.preventDefault();
                if (al.trim()) {
                  setE(e, { aliases: (e.aliases || []).concat(al.trim()) }, "added name " + al);
                  setAl("");
                }
              },
            },
            React.createElement("input", {
              id: "al-" + e.id,
              className: "inp w-44",
              value: al,
              onChange: (ev) => setAl(ev.target.value),
              placeholder: "Add a spelling",
            }),
            React.createElement("button", { className: "btn", type: "submit" }, "Add"),
          ),
      ),
    ),
    React.createElement(
      "div",
      null,
      React.createElement(
        "div",
        { className: "text-xxs uppercase tracking-wide text-mute font-semibold mb-1" },
        "Site-specific rates ",
        React.createElement(
          "span",
          { className: "normal-case font-normal" },
          "(only where pay differs from the hourly rate above, e.g. a prevailing-wage building)",
        ),
      ),
      React.createElement(
        "table",
        { className: "tbl bg-panel border border-line rounded" },
        React.createElement(
          "thead",
          null,
          React.createElement(
            "tr",
            null,
            React.createElement("th", null, "Property"),
            React.createElement("th", null, "Position"),
            React.createElement("th", { className: "n" }, "Rate"),
            React.createElement("th", { className: "n" }, "Supplement"),
            React.createElement("th", null),
          ),
        ),
        React.createElement(
          "tbody",
          null,
          mine.map((r, i) =>
            React.createElement(
              "tr",
              { key: i },
              React.createElement("td", null, names.prop(r.propId)),
              React.createElement("td", null, r.position || "Any"),
              React.createElement("td", { className: "n" }, money(+r.reg)),
              React.createElement("td", { className: "n" }, r.supp ? money(+r.supp) : "-"),
              React.createElement(
                "td",
                { className: "n" },
                edit &&
                  React.createElement(
                    "button",
                    {
                      className: "btn !py-0.5",
                      "aria-label": "Remove rate",
                      onClick: () =>
                        ctx.update(
                          (s) => ({ ...s, rates: s.rates.filter((y) => y !== r) }),
                          "Removed site rate",
                          e.name + " at " + names.prop(r.propId),
                        ),
                    },
                    React.createElement(Icon, { n: "Trash2", s: 12 }),
                  ),
              ),
            ),
          ),
          !mine.length &&
            React.createElement(
              "tr",
              null,
              React.createElement("td", { colSpan: 5, className: "text-mute" }, "None. The hourly rate applies everywhere."),
            ),
        ),
      ),
      edit &&
        React.createElement(
          "div",
          { className: "grid gap-1.5 mt-1.5 items-end", style: { gridTemplateColumns: "1fr 130px 80px 80px auto" } },
          React.createElement(Sel, {
            id: "xr-p-" + e.id,
            className: "inp",
            value: x.propId,
            onChange: (v) => setX({ ...x, propId: v }),
            options: [["", "Property"]].concat(propOpts.slice(1)),
          }),
          React.createElement(Sel, {
            id: "xr-pos-" + e.id,
            className: "inp",
            value: x.position,
            onChange: (v) => setX({ ...x, position: v }),
            options: [["", "Any position"]].concat(POSITIONS.map((p) => [p, p])),
          }),
          React.createElement("input", {
            id: "xr-r-" + e.id,
            className: "inp text-right",
            placeholder: "Rate",
            value: x.reg,
            onChange: (ev) => setX({ ...x, reg: ev.target.value }),
          }),
          React.createElement("input", {
            id: "xr-s-" + e.id,
            className: "inp text-right",
            placeholder: "Supp",
            value: x.supp,
            onChange: (ev) => setX({ ...x, supp: ev.target.value }),
          }),
          React.createElement(
            "button",
            {
              className: "btn",
              disabled: !x.propId || !(parseFloat(x.reg) > 0),
              onClick: () => {
                ctx.update(
                  (s) => ({
                    ...s,
                    rates: (s.rates || [])
                      .filter((y) => !(y.empId === e.id && y.propId === x.propId && (y.position || "") === x.position))
                      .concat({
                        empId: e.id,
                        propId: x.propId,
                        position: x.position,
                        reg: parseFloat(x.reg),
                        supp: parseFloat(x.supp) || 0,
                      }),
                  }),
                  "Added site rate",
                  e.name + " at " + names.prop(x.propId) + ": " + x.reg,
                );
                setX({ propId: "", position: "", reg: "", supp: "" });
              },
            },
            React.createElement(Icon, { n: "Plus" }),
            "Add",
          ),
        ),
    ),
  );
}
function Steps({ ctx }) {
  const { state, month, can, locked } = ctx;
  const c = ctx.cm;
  const per = (state.periods || {})[month] || {};
  const signed = per.steps || {};
  const expected = OM.saturdays(month),
    missing = expected.filter((w) => !c.weeks.includes(w));
  const worked = new Set(c.rows.map((r) => r.empId));
  const emp = new Map(state.employees.map((e) => [e.id, e]));
  const noRate = [...worked].filter((id) => emp.get(id) && emp.get(id).rate == null).length,
    review = [...worked].filter((id) => emp.get(id) && emp.get(id).review && emp.get(id).rate != null).length;
  const setup = c.props.filter((P) => P.prop.setup && P.rows.length).length,
    noBudget = c.lines.filter((L) => L.flag === "No budget line" || L.flag === "Budget is 0").length;
  const flagged = c.rows.filter((r) => r.flags && r.flags.length).length,
    edited = c.rows.filter((r) => r.edited).length;
  const overProps = c.props.filter((P) => P.overHrs > 0).length,
    zero = c.props.filter((P) => P.zero).length;
  const needRate = c.lines.filter((L) => L.flag === "Needs rate").length,
    rowsNoRate = c.rows.filter((r) => r.missing && (r.ot || r.sick || r.vac || r.holHrs)).length;
  const toBill = c.props.filter((P) => P.total > 0.004),
    numbered = toBill.filter((P) => P.invoice.no).length,
    adj = (per.adjustments || []).length;
  const stale = per.exported && Math.abs(per.exported.total - OM.r2(c.tot.total)) > 0.004;
  const sign = (key, label) =>
    ctx.update(
      (s) => {
        const p = s.periods[month] || { status: "open", adjustments: [], invoices: {} };
        const steps = { ...(p.steps || {}) };
        if (steps[key]) delete steps[key];
        else steps[key] = { by: ctx.who.name, at: new Date().toISOString() };
        return { ...s, periods: { ...s.periods, [month]: { ...p, steps } } };
      },
      signed[key] ? "Re-opened step" : "Signed off step",
      OM.monthName(month) + ": " + label,
    );
  const lock = () =>
    ctx.update(
      (s) => {
        const p = s.periods[month] || { status: "open", adjustments: [], invoices: {} };
        return { ...s, periods: { ...s.periods, [month]: lockPeriod(p, s, locked) } };
      },
      locked ? "Unlocked period" : "Locked period",
      OM.monthName(month),
    );
  const n = (k, one, many) => k + " " + (k === 1 ? one : many);
  const monthHols = OM.monthHolidays(OM.settingsFor(state, month), month),
    undecided = monthHols.filter((x) => !x.choice);
  const S = [
    {
      key: "prep",
      who: "Controller",
      perm: "master",
      title: "Update what changed since last month",
      manual: true,
      text: "Enter raises, new hires, leavers, new buildings and budget changes you already know about, so the import prices hours correctly.",
      links: [
        ["employees", "Employees and rates"],
        ["properties", "Properties and budgets"],
      ],
    },
    {
      key: "import",
      who: "Clerk",
      perm: "import",
      title: "Import the Timesheets report for every week",
      done: c.weeks.length > 0 && !missing.length,
      attn: c.weeks.length > 0 && missing.length > 0,
      text:
        c.weeks.length +
        " of " +
        expected.length +
        " weeks loaded" +
        (missing.length
          ? ". Still needed: week ending " + missing.map((w) => OM.fmtWeek(w).replace(/\/\d{4}$/, "")).join(", ") + "."
          : ".") +
        " During import you match any site or employee name the app does not recognize, and the hours must tie to the report total before you commit.",
      links: [["import", "Import timesheets"]],
    },
    {
      key: "holidays",
      who: "Controller",
      perm: "settings",
      title: "Confirm this month's holidays",
      done: !undecided.length,
      attn: undecided.length > 0,
      text: !monthHols.length
        ? "No holidays fall in this month."
        : monthHols
            .map((x) => {
              const w = OM.workedOn(state, x.date);
              return (
                x.name +
                " (" +
                OM.fmtWeek(x.date).replace(/\/\d{4}$/, "") +
                "): " +
                (x.choice === "bill"
                  ? "time and a half"
                  : x.choice === "no"
                    ? "ordinary day"
                    : "not decided, so it is billing as an ordinary day") +
                (w.hours ? ", " + w.hours.toFixed(1) + " hrs worked by " + w.people + " people" : "")
              );
            })
            .join(". ") + ".",
      links: [["rules", "Billing rules"]],
    },
    {
      key: "setup",
      who: "Clerk and Controller",
      perm: "staff",
      title: "Set up anyone and anything new",
      done: c.weeks.length > 0 && !noRate && !setup && !noBudget,
      attn: noRate + setup + noBudget > 0,
      text:
        [
          noRate ? n(noRate, "employee with hours has no pay rate", "employees with hours have no pay rate") : "",
          review ? n(review, "new employee to review", "new employees to review") : "",
          setup ? n(setup, "new property needs budget and terms", "new properties need budgets and terms") : "",
          noBudget ? n(noBudget, "position has hours but no budget", "positions have hours but no budget") : "",
        ]
          .filter(Boolean)
          .join(". ") || "Every employee with hours has a pay rate and every position worked has a budget.",
      links: [
        ["employees", "Employees and rates"],
        ["properties", "Properties and budgets"],
      ],
    },
    {
      key: "ledger",
      who: "Clerk",
      perm: "ledger",
      title: "Review and correct the ledger",
      manual: true,
      attn: flagged > 0 && !signed.ledger,
      text:
        n(flagged, "row is flagged", "rows are flagged") +
        " (cover shifts, work outside the assigned building, punches with no site). " +
        n(edited, "row has", "rows have") +
        " been corrected by hand. Move hours logged to the wrong building, then sign off.",
      links: [["ledger", "Timesheet ledger"]],
    },
    {
      key: "variance",
      who: "Property Accountant",
      perm: "billback",
      title: "Review budget variances",
      manual: true,
      text:
        n(overProps, "property is", "properties are") +
        " over budget for " +
        c.tot.overHrs.toFixed(1) +
        " hours" +
        (zero ? ", and " + n(zero, "budgeted property has", "budgeted properties have") + " no hours at all" : "") +
        ". Open a property to see who coded the hours. Send anything that looks wrong back to the ledger.",
      links: [["dashboard", "Overage dashboard"]],
    },
    {
      key: "open",
      who: "Property Accountant",
      perm: "billback",
      title: "Clear the items that are billing at $0",
      done: c.weeks.length > 0 && !needRate && !rowsNoRate,
      attn: needRate + rowsNoRate > 0,
      text:
        needRate + rowsNoRate
          ? [
              needRate ? n(needRate, "over-budget line has", "over-budget lines have") + " no rate basis" : "",
              rowsNoRate
                ? n(rowsNoRate, "row of overtime, sick or vacation has", "rows of overtime, sick or vacation have") + " no pay rate"
                : "",
            ]
              .filter(Boolean)
              .join(", and ") + ". Set a rate basis on each line in the billback manager, or mark it not billable."
          : "Every billable charge has a rate.",
      links: [
        ["billback", "Billback manager"],
        ["employees", "Employees and rates"],
      ],
    },
    {
      key: "adjust",
      who: "Property Accountant",
      perm: "billback",
      title: "Apply adjustments, credits and re-classes",
      manual: true,
      text:
        n(adj, "adjustment", "adjustments") +
        " entered. Add prior-period amounts, credits, management fee overrides, and re-class insurance work to a claim code. Sign off when there are no more.",
      links: [["billback", "Billback manager"]],
    },
    {
      key: "export",
      who: "Property Accountant",
      perm: "billback",
      title: "Export the invoice lines and record invoice numbers",
      done: !!per.exported && !stale && numbered === toBill.length && toBill.length > 0,
      attn: stale,
      text:
        (per.exported
          ? "Exported by " +
            per.exported.by +
            " on " +
            new Date(per.exported.at).toLocaleDateString() +
            " at " +
            money(per.exported.total) +
            (stale ? ". The total has changed to " + money(c.tot.total) + " since then: export again" : "")
          : "Not exported yet") +
        ". " +
        numbered +
        " of " +
        toBill.length +
        " invoices have a number. Total to invoice " +
        money(c.tot.total) +
        ".",
      links: [["billback", "Billback manager"]],
    },
    {
      key: "lock",
      who: "Property Accountant or Controller",
      perm: "billback",
      title: "Lock the month",
      done: locked,
      text: locked
        ? "Locked. Hours, billbacks and adjustments for " +
          OM.monthName(month) +
          " can no longer be changed. Only the Controller can unlock it."
        : "Locking freezes the ledger and the billbacks so the invoiced figures cannot drift.",
      action: React.createElement(
        "button",
        { id: "step-lock", className: "btn", disabled: !can.billback || (locked && !can.master), onClick: lock },
        React.createElement(Icon, { n: locked ? "Unlock" : "Lock" }),
        locked ? "Unlock month" : "Lock month",
      ),
    },
  ];
  S.forEach((s) => {
    if (s.manual) s.done = !!signed[s.key];
  });
  const doneCount = S.filter((s) => s.done).length,
    next = S.find((s) => !s.done);
  return React.createElement(
    "div",
    { className: "max-w-5xl" },
    React.createElement(
      "div",
      { className: "flex flex-wrap items-center gap-3 mb-2" },
      React.createElement(
        "div",
        { className: "font-disp font-semibold text-sm" },
        OM.monthName(month),
        ": ",
        doneCount,
        " of ",
        S.length,
        " steps done",
      ),
      React.createElement(
        "div",
        { className: "h-2 w-56 rounded-sm bg-head overflow-hidden" },
        React.createElement("div", {
          className: "h-full",
          style: { width: (doneCount / S.length) * 100 + "%", background: "var(--under)" },
        }),
      ),
      next
        ? React.createElement("span", { className: "text-mute" }, "Next: step ", S.indexOf(next) + 1, ", ", next.title.toLowerCase(), ".")
        : React.createElement(Pill, { tone: "under" }, React.createElement(Icon, { n: "Check", s: 11 }), "Month complete"),
      React.createElement(
        "span",
        { className: "ml-auto text-mute" },
        "Total to invoice so far ",
        React.createElement("span", { className: "font-semibold text-ink" }, money(c.tot.total)),
      ),
    ),
    React.createElement(
      "ol",
      { className: "bg-panel border border-line rounded divide-y divide-line" },
      S.map((s, i) => {
        const tone = s.done ? "under" : s.attn ? "warn" : s === next ? "accent" : "mute";
        return React.createElement(
          "li",
          {
            key: s.key,
            className: "flex gap-3 px-3 py-2 items-start",
            style: { borderLeft: "3px solid var(--" + (tone === "mute" ? "line" : tone) + ")" },
          },
          React.createElement(
            "div",
            {
              className:
                "w-6 h-6 rounded-full grid place-items-center font-disp font-semibold shrink-0 " +
                (s.done ? "bg-underbg text-under" : s === next ? "bg-accentbg text-accent" : "bg-head text-mute"),
            },
            s.done ? React.createElement(Icon, { n: "Check", s: 13 }) : i + 1,
          ),
          React.createElement(
            "div",
            { className: "flex-1 min-w-0" },
            React.createElement(
              "div",
              { className: "flex flex-wrap items-center gap-2" },
              React.createElement("span", { className: "font-semibold text-sm" }, s.title),
              React.createElement(Pill, { tone: "mute" }, s.who),
              React.createElement(
                Pill,
                { tone },
                s.done ? "Done" : s.attn ? "Needs attention" : s === next ? "Do this next" : "Not started",
              ),
              s.manual &&
                signed[s.key] &&
                React.createElement(
                  "span",
                  { className: "text-mute" },
                  "Signed off by ",
                  signed[s.key].by,
                  ", ",
                  new Date(signed[s.key].at).toLocaleDateString(),
                ),
            ),
            React.createElement("p", { className: "text-mute mt-0.5", style: { maxWidth: "78ch" } }, s.text),
          ),
          React.createElement(
            "div",
            { className: "flex flex-wrap gap-1.5 justify-end shrink-0", style: { maxWidth: 330 } },
            (s.links || []).map(([v, l]) =>
              React.createElement(
                "button",
                { key: v, className: "btn", onClick: () => ctx.go(v) },
                l,
                React.createElement(Icon, { n: "ChevronRight", s: 12 }),
              ),
            ),
            s.manual &&
              React.createElement(
                "button",
                {
                  id: "sign-" + s.key,
                  className: signed[s.key] ? "btn" : "btn-p",
                  disabled: !can[s.perm] || locked,
                  title: !can[s.perm] ? "Signed off by: " + s.who : "",
                  onClick: () => sign(s.key, s.title),
                },
                signed[s.key] ? "Re-open" : "Sign off",
              ),
            s.action,
          ),
        );
      }),
    ),
    React.createElement(
      "p",
      { className: "text-mute mt-2" },
      "Steps 2, 3, 4, 7, 9 and 10 tick themselves off from the data. The others are a judgement, so the person responsible signs them off. Every sign-off is recorded in the change log.",
    ),
  );
}
function Holidays({ ctx, edit }) {
  const { state } = ctx,
    S = state.settings;
  const [f, setF] = useState({ date: "", name: "" });
  const today = new Date().toISOString().slice(0, 10);
  const save = (patch, detail) =>
    ctx.update((s) => ({ ...s, settings: { ...s.settings, ...patch(s.settings) } }), "Changed holiday rules", detail);
  const choose = (key, name, v) =>
    save(
      (x) => ({ holidays: { ...(x.holidays || {}), [key]: v } }),
      name + ": " + (v === "bill" ? "time and a half" : v === "no" ? "ordinary day" : "not decided"),
    );
  // what billing each loaded holiday at time and a half adds to its month
  const info = useMemo(() => {
    const out = {};
    const weeks = Object.keys(state.weeks).sort();
    if (!weeks.length) return out;
    const years = [...new Set(weeks.map((w) => w.slice(0, 4)))];
    for (const [key, , at] of OM.HOLIDAYS)
      for (const y of years) {
        const date = at(+y),
          w = OM.workedOn(state, date);
        if (!w.loaded) continue;
        const month = OM.monthOf(OM.weekEnding(date)),
          total = (v) => {
            const st = {
              ...state,
              periods: { ...state.periods, [month]: undefined },
              settings: { ...S, holidays: { ...(S.holidays || {}), [key]: v } },
            };
            return OM.calc(st, month).tot.total;
          };
        out[key] = { date, ...w, adds: OM.r2(total("bill") - total("no")), locked: OM.weekLocked(state, OM.weekEnding(date)) };
      }
    return out;
  }, [state]);
  const next = (at) => {
    const y = +today.slice(0, 4);
    return at(y) >= today ? at(y) : at(y + 1);
  };
  const day = (d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(d + "T00:00:00Z").getUTCDay()] + " " + OM.fmtWeek(d);
  const customs = S.holidayDates || [];
  return h(
    "section",
    { id: "holidays", className: "bg-panel border border-line rounded", style: { gridColumn: "1 / -1" } },
    h("div", { className: "px-3 py-1.5 border-b border-line font-semibold" }, "Holidays at time and a half"),
    h(
      "div",
      { className: "overflow-auto" },
      h(
        "table",
        { className: "tbl" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", null, "Holiday"),
            h("th", null, "Next date"),
            h("th", null, "Last one on file"),
            h("th", { className: "n" }, "Hours worked"),
            h("th", { className: "n" }, "Time and a half adds"),
            h("th", null, "Treat as"),
          ),
        ),
        h(
          "tbody",
          null,
          OM.HOLIDAYS.map(([key, name, at]) => {
            const i = info[key],
              v = (S.holidays || {})[key] || "";
            return h(
              "tr",
              { key, className: "row" },
              h("td", { className: "font-semibold whitespace-nowrap" }, name),
              h("td", { className: "whitespace-nowrap" }, day(next(at))),
              h("td", { className: "whitespace-nowrap text-mute" }, i ? day(i.date) + (i.locked ? " (month locked)" : "") : "-"),
              h("td", { className: "n" }, i ? (i.daily ? hrs(i.hours) : "No daily hours") : "-"),
              h("td", { className: "n" }, i && i.daily ? moneyZ(i.adds) : "-"),
              h(
                "td",
                { style: { width: 190 } },
                h(Sel, {
                  id: "hol-" + key,
                  className: "!w-44" + (v ? "" : " text-warn"),
                  value: v,
                  disabled: !edit,
                  onChange: (x) => choose(key, name, x),
                  options: [
                    ["", "Not decided"],
                    ["bill", "Time and a half"],
                    ["no", "Ordinary day"],
                  ],
                }),
              ),
            );
          }),
          customs.map((x) =>
            h(
              "tr",
              { key: x.id, className: "row" },
              h("td", { className: "font-semibold" }, x.name),
              h("td", { className: "whitespace-nowrap" }, day(x.date)),
              h("td", { className: "text-mute" }, "One date only"),
              h("td", { className: "n" }, hrs(OM.workedOn(state, x.date).hours)),
              h("td", { className: "n" }, "-"),
              h(
                "td",
                null,
                "Time and a half ",
                edit &&
                  h(
                    "button",
                    {
                      className: "btn !py-0.5",
                      title: "Remove " + x.name,
                      onClick: () =>
                        save(
                          (y) => ({ holidayDates: (y.holidayDates || []).filter((z) => z.id !== x.id) }),
                          "Removed " + x.name + ", " + OM.fmtWeek(x.date),
                        ),
                    },
                    h(Icon, { n: "Trash2", s: 12 }),
                  ),
              ),
            ),
          ),
        ),
      ),
    ),
    h(
      "div",
      { className: "p-3 space-y-2" },
      edit &&
        h(
          "form",
          {
            className: "flex flex-wrap gap-2 items-end",
            onSubmit: (e) => {
              e.preventDefault();
              if (!f.date || !f.name.trim()) return;
              const x = { id: OM.uid("h"), date: f.date, name: f.name.trim() };
              save((y) => ({ holidayDates: (y.holidayDates || []).concat(x) }), "Added " + x.name + ", " + OM.fmtWeek(x.date));
              setF({ date: "", name: "" });
            },
          },
          h(Field, {
            label: "Another date",
            id: "hol-date",
            type: "date",
            value: f.date,
            onChange: (e) => setF({ ...f, date: e.target.value }),
          }),
          h(Field, {
            label: "Name",
            id: "hol-name",
            placeholder: "Christmas Eve",
            value: f.name,
            onChange: (e) => setF({ ...f, name: e.target.value }),
          }),
          h("button", { id: "hol-add", type: "submit", className: "btn" }, h(Icon, { n: "Plus" }), "Add date"),
        ),
      [
        [
          "premium",
          "Bill the extra half only (recommended)",
          "The hours stay in the building's regular hours and count against its budget. The bill adds hours x rate x 0.5 x the bill-back multiplier.",
        ],
        [
          "full",
          "Bill the whole time and a half",
          "The hours come out of regular hours and no longer count against the budget. The bill is hours x rate x 1.5 x the bill-back multiplier, like overtime.",
        ],
      ].map(([k, l, d]) =>
        h(
          "label",
          { key: k, className: "flex gap-2 items-start" },
          h("input", {
            type: "radio",
            name: "holm",
            id: "holm-" + k,
            className: "mt-0.5",
            disabled: !edit,
            checked: (S.holidayMode || "premium") === k,
            onChange: () => save(() => ({ holidayMode: k }), "Holiday billing: " + l),
          }),
          h("span", null, h("span", { className: "font-semibold" }, l), h("br"), h("span", { className: "text-mute" }, d)),
        ),
      ),
      h(
        "p",
        { className: "text-mute border-t border-line pt-2", style: { maxWidth: "95ch" } },
        "Dates are worked out for every year. Hours already counted as overtime are not raised a second time, and salaried staff are left out. Choices apply to every month that is not locked.",
      ),
    ),
  );
}
function Admin({ ctx }) {
  const { state, can } = ctx;
  const S = state.settings,
    edit = can.settings;
  const [tab, setTab] = useState("rules");
  const set = (k, v, label) =>
    ctx.update((s) => ({ ...s, settings: { ...s.settings, [k]: v } }), "Changed setting", label + ": " + S[k] + " to " + v);
  const F = [
    ["burden", "Burden", "Employer cost on pay. Cost = pay x burden."],
    ["otMult", "Overtime multiplier", "Overtime pay = hours x rate x this."],
    ["billMult", "Bill-back multiplier", "Overtime, sick and vacation bill = pay x this."],
    ["markup", "Overage markup", "Hourly budget overage = hours x rate x burden x this."],
    ["emergRate", "Emergency rate $/hr", "Used where a property has no flat Off Hours rate."],
  ];
  const M = [
    [
      "assignment",
      "By hours over budget (recommended)",
      "An employee's overtime is shared between the buildings they worked, in proportion to the hours they worked there that were over that building's budget for the week. A building that stayed within budget is not charged. If none was over budget, the overtime stays where the hours past 40 were worked.",
    ],
    ["incurred", "Where incurred", "Charged to whichever property the employee was at once they passed 40 hours, in time order."],
    ["blended", "Blended", "Spread across every property the employee worked, in proportion to hours."],
  ];
  return React.createElement(
    "div",
    { className: "flex flex-col h-full min-h-0" },
    React.createElement(
      Bar,
      { right: !edit && React.createElement(ReadOnly, { why: "only the Controller can change settings" }) },
      [
        ["rules", "Billing rules"],
        ["audit", "Change log (" + (state.audit || []).length + ")"],
        ["data", "Data"],
      ]
        .concat(ctx.storeMode === "cloud" && edit ? [["team", "Team"]] : [])
        .map(([k, l]) => React.createElement("button", { key: k, className: tab === k ? "btn-p" : "btn", onClick: () => setTab(k) }, l)),
    ),
    tab === "rules" &&
      React.createElement(
        "div",
        { className: "grid gap-3 overflow-auto", style: { gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))" } },
        React.createElement(
          "section",
          { className: "bg-panel border border-line rounded" },
          React.createElement("div", { className: "px-3 py-1.5 border-b border-line font-semibold" }, "Multipliers"),
          React.createElement(
            "table",
            { className: "tbl" },
            React.createElement(
              "tbody",
              null,
              F.map(([k, l, d]) =>
                React.createElement(
                  "tr",
                  { key: k },
                  React.createElement("td", { className: "font-semibold whitespace-nowrap" }, l),
                  React.createElement(
                    "td",
                    { style: { width: 90 } },
                    React.createElement(Edit, {
                      id: "set-" + k,
                      num: true,
                      className: "!border-line",
                      disabled: !edit,
                      value: S[k],
                      onCommit: (v) => v > 0 && set(k, v, l),
                    }),
                  ),
                  React.createElement("td", { className: "text-mute" }, d),
                ),
              ),
              React.createElement(
                "tr",
                null,
                React.createElement("td", { className: "font-semibold" }, "GL account"),
                React.createElement(
                  "td",
                  null,
                  React.createElement(Edit, {
                    id: "set-gl",
                    className: "!border-line",
                    disabled: !edit,
                    value: S.glAccount,
                    onCommit: (v) => set("glAccount", v, "GL account"),
                  }),
                ),
                React.createElement(
                  "td",
                  null,
                  React.createElement(Edit, {
                    className: "!border-line",
                    disabled: !edit,
                    value: S.glName,
                    onCommit: (v) => set("glName", v, "GL account name"),
                  }),
                ),
              ),
            ),
          ),
        ),
        React.createElement(
          "section",
          { className: "bg-panel border border-line rounded" },
          React.createElement("div", { className: "px-3 py-1.5 border-b border-line font-semibold" }, "Overtime across buildings"),
          React.createElement(
            "div",
            { className: "p-3 space-y-2" },
            M.map(([k, l, d]) =>
              React.createElement(
                "label",
                { key: k, className: "flex gap-2 items-start" },
                React.createElement("input", {
                  type: "radio",
                  name: "otm",
                  className: "mt-0.5",
                  disabled: !edit,
                  checked: (S.otMethod || "assignment") === k,
                  onChange: () => set("otMethod", k, "Overtime method"),
                }),
                React.createElement(
                  "span",
                  null,
                  React.createElement("span", { className: "font-semibold" }, l),
                  React.createElement("br", null),
                  React.createElement("span", { className: "text-mute" }, d),
                ),
              ),
            ),
            React.createElement(
              "p",
              { className: "text-mute border-t border-line pt-2" },
              "Applies to the next import. Weeks already in the ledger keep their split until you re-import or correct them by hand.",
            ),
          ),
        ),
        React.createElement(Holidays, { ctx, edit }),
        React.createElement(
          "section",
          { className: "bg-panel border border-line rounded" },
          React.createElement("div", { className: "px-3 py-1.5 border-b border-line font-semibold" }, "Who can do what"),
          React.createElement(
            "table",
            { className: "tbl" },
            React.createElement(
              "thead",
              null,
              React.createElement(
                "tr",
                null,
                React.createElement("th", null, "Area"),
                Object.values(ROLES).map((r) => React.createElement("th", { key: r }, r)),
              ),
            ),
            React.createElement(
              "tbody",
              null,
              [
                ["Import timesheets, map names", "import"],
                ["Correct hours in the ledger", "ledger"],
                ["Employees and pay rates", "staff"],
                ["Billbacks, adjustments, export, lock month", "billback"],
                ["Properties, budgets, billing terms", "master"],
                ["Billing rules", "settings"],
              ].map(([l, k]) =>
                React.createElement(
                  "tr",
                  { key: k },
                  React.createElement("td", null, l),
                  Object.keys(ROLES).map((r) =>
                    React.createElement(
                      "td",
                      { key: r },
                      CAN[k].includes(r)
                        ? React.createElement(Icon, { n: "Check", className: "text-under" })
                        : React.createElement("span", { className: "text-mute" }, "View"),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    tab === "audit" &&
      React.createElement(
        "div",
        { className: "grid-wrap" },
        React.createElement(
          "table",
          { className: "tbl" },
          React.createElement(
            "thead",
            null,
            React.createElement(
              "tr",
              null,
              React.createElement("th", null, "When"),
              React.createElement("th", null, "Who"),
              React.createElement("th", null, "Role"),
              React.createElement("th", null, "Action"),
              React.createElement("th", null, "Detail"),
            ),
          ),
          React.createElement(
            "tbody",
            null,
            (state.audit || []).map((a, i) =>
              React.createElement(
                "tr",
                { key: i },
                React.createElement("td", { className: "whitespace-nowrap text-mute" }, new Date(a.at).toLocaleString()),
                React.createElement("td", { className: "whitespace-nowrap" }, a.by),
                React.createElement("td", { className: "whitespace-nowrap text-mute" }, ROLES[a.role] || a.role),
                React.createElement("td", { className: "whitespace-nowrap font-semibold" }, a.action),
                React.createElement("td", null, a.detail),
              ),
            ),
            !(state.audit || []).length &&
              React.createElement(
                "tr",
                null,
                React.createElement(
                  "td",
                  { colSpan: 5, className: "text-mute" },
                  "No changes yet. Every edit, import and adjustment is recorded here.",
                ),
              ),
          ),
        ),
      ),
    tab === "team" && React.createElement(Team, { ctx }),
    tab === "data" &&
      React.createElement(
        "div",
        { className: "bg-panel border border-line rounded p-3 max-w-2xl space-y-2" },
        React.createElement(
          "p",
          null,
          React.createElement("span", { className: "font-semibold" }, "Where changes are kept: "),
          ctx.storeMode === "cloud"
            ? "in the shared database. Everyone on the team works on the same data, and changes from other people appear within a few seconds."
            : ctx.storeMode === "shared"
              ? "in this page's shared database. Anyone you share the page with as a contributor sees the same data. Two people editing the same section at once: the last save wins."
              : ctx.storeMode === "local"
                ? "in this browser only. Other people and other devices do not see them. Download a backup regularly."
                : "nowhere. This view cannot store data, so changes are lost when the page closes.",
        ),
        React.createElement(
          "p",
          { className: "text-mute" },
          state.properties.length,
          " properties, ",
          state.budgetLines.length,
          " budget lines, ",
          state.employees.length,
          " employees, ",
          Object.keys(state.weeks).length,
          " weeks of timesheets.",
        ),
        Object.keys(state.updateReports || {}).map((id) =>
          React.createElement(
            "button",
            { key: id, className: "btn mr-2", onClick: () => ctx.seeUpdate(id) },
            React.createElement(Icon, { n: "FileSpreadsheet" }),
            "What the ",
            state.updateReports[id].label,
            " changed",
          ),
        ),
        React.createElement(
          "div",
          { className: "border-t border-line pt-2 space-y-1.5" },
          React.createElement("p", { className: "font-semibold" }, "Backup"),
          React.createElement(
            "p",
            { className: "text-mute" },
            "A backup file holds everything: properties, budgets, employees, rates, timesheets, adjustments and the change log. Use it to move data between browsers or to the hosted site, and keep one after each month-end.",
          ),
          React.createElement(
            "div",
            { className: "flex flex-wrap gap-2" },
            React.createElement(
              "button",
              {
                id: "backup",
                className: "btn",
                onClick: () =>
                  saveFile(
                    "Monarch-overages-backup-" + new Date().toISOString().slice(0, 10) + ".json",
                    JSON.stringify(state),
                    ctx.showFile,
                  ),
              },
              React.createElement(Icon, { n: "Download" }),
              "Download backup",
            ),
            React.createElement("input", {
              id: "restore-file",
              type: "file",
              accept: ".json,application/json",
              className: "hidden",
              onChange: async (ev) => {
                const f = ev.target.files[0];
                ev.target.value = "";
                if (!f) return;
                try {
                  const d = JSON.parse(await f.text());
                  if (!d || !Array.isArray(d.properties) || !Array.isArray(d.employees) || !d.weeks) throw new Error("bad");
                  ctx.confirm(
                    "Replace all data with this backup?",
                    f.name +
                      ": " +
                      d.properties.length +
                      " properties, " +
                      d.employees.length +
                      " employees, " +
                      Object.keys(d.weeks).length +
                      " weeks of timesheets. Everything currently here is replaced, including locked months.",
                    () => ctx.update(() => ({ ...EMPTY_STATE(), ...d }), "Restored backup", f.name, { replace: true }),
                  );
                } catch (e) {
                  ctx.confirm("That file is not a backup from this app", "Choose a .json file made with Download backup.", () => {});
                }
              },
            }),
            React.createElement(
              "button",
              { id: "restore", className: "btn", disabled: !edit, onClick: () => document.getElementById("restore-file").click() },
              React.createElement(Icon, { n: "Upload" }),
              "Restore from backup",
            ),
            ctx.storeMode === "cloud" &&
              edit &&
              (ls.get("om-state-v1", {}).properties || []).length > 0 &&
              React.createElement(
                "button",
                {
                  id: "copy-local",
                  className: "btn",
                  onClick: () => {
                    const d = ls.get("om-state-v1", {});
                    ctx.confirm(
                      "Replace the shared data with this browser's data?",
                      "This browser still holds " +
                        d.properties.length +
                        " properties, " +
                        d.employees.length +
                        " employees and " +
                        Object.keys(d.weeks).length +
                        " weeks from before the shared database. Everything in the shared database is replaced, for everyone.",
                      () => ctx.update(() => ({ ...EMPTY_STATE(), ...d }), "Loaded data from a browser", "", { replace: true }),
                    );
                  },
                },
                React.createElement(Icon, { n: "Upload" }),
                "Use the data saved in this browser",
              ),
          ),
        ),
        React.createElement(
          "button",
          {
            id: "reset",
            className: "btn",
            disabled: !edit,
            onClick: () =>
              ctx.confirm(
                window.OM_SEED ? "Reset everything to the September starting data?" : "Clear all data?",
                "All imports, edits, rates and adjustments are discarded, including locked months. Download a backup first if you may need them.",
                ctx.reset,
              ),
          },
          React.createElement(Icon, { n: "RotateCcw" }),
          window.OM_SEED ? "Reset to September starting data" : "Clear all data",
        ),
      ),
  );
}
function updateSummary(R) {
  const p = [];
  if (R.filled.length) p.push(R.filled.length + " missing pay rates filled");
  if (R.changed.length) p.push(R.changed.length + " rates updated");
  if (R.added.length) p.push(R.added.length + " employees added");
  if (R.budgetChanged.length) p.push(R.budgetChanged.length + " budgets changed");
  if (R.budgetAdded) p.push(R.budgetAdded + " budget lines added");
  if (R.salaried.length) p.push(R.salaried.length + " salaried supers marked");
  return p.join(", ") || "nothing needed changing";
}
function UpdateReport({ u }) {
  const R = u.report;
  const Sec = ({ t, items, note }) =>
    !items.length
      ? null
      : React.createElement(
          "div",
          { className: "mb-2" },
          React.createElement("div", { className: "font-semibold" }, t, " (", items.length, ")"),
          note && React.createElement("div", { className: "text-mute" }, note),
          React.createElement(
            "ul",
            { className: "mt-0.5 columns-2 gap-6" },
            items.map((x, i) => React.createElement("li", { key: i, className: "break-inside-avoid" }, x)),
          ),
        );
  return React.createElement(
    "div",
    { className: "overflow-auto", style: { maxHeight: 460 } },
    React.createElement(
      "p",
      { className: "text-mute mb-2" },
      "Applied ",
      new Date(u.at).toLocaleString(),
      ". Nothing was deleted. Weeks already in the ledger keep their overtime split and positions until you re-import them.",
    ),
    React.createElement(Sec, { t: "Missing pay rates filled", items: R.filled }),
    React.createElement(Sec, { t: "Pay rates updated to the October rate", items: R.changed }),
    React.createElement(Sec, { t: "Matched to a different spelling", items: R.fuzzy, note: "Check these are the same person." }),
    React.createElement(Sec, {
      t: "Employees added (on the October pay-rate list, not yet in the app)",
      items: R.added,
      note: "They match by name on the next import. If one is already here under a Timesheets spelling, add that spelling under Other names.",
    }),
    React.createElement(Sec, { t: "Salaried supers: overtime is billed as regular hours", items: R.salaried }),
    React.createElement(Sec, { t: "Budget hours changed to the October figure", items: R.budgetChanged }),
    React.createElement(Sec, { t: "Budgets kept because the workbook shows 0 (flagged UPDATE BUDGET there)", items: R.budgetKept }),
    React.createElement(Sec, { t: "Properties added", items: R.newProps }),
    React.createElement(
      "p",
      { className: "text-mute" },
      "Also: ",
      R.budgetAdded,
      " budget lines added, ",
      R.budgetSame,
      " unchanged, ",
      R.aliases,
      " payroll site spellings added.",
    ),
  );
}
const h = React.createElement;
const Field = ({ label, ...p }) =>
  h("label", { className: "flex flex-col gap-0.5" }, label, h("input", { ...p, className: "inp !py-1.5 " + (p.className || "") }));
const Center = ({ children }) =>
  h(
    "div",
    { className: "h-full flex items-center justify-center p-4" },
    h(
      "div",
      { className: "bg-panel border border-line rounded p-5 w-full max-w-sm space-y-3" },
      h(
        "div",
        null,
        h("h1", { className: "font-disp font-semibold text-[17px] leading-6" }, "Monarch Realty"),
        h("p", { className: "text-mute" }, "Staffing overages"),
      ),
      children,
    ),
  );
const Err = ({ children }) => h("div", { role: "alert", className: "bg-overbg text-over rounded px-3 py-1.5" }, children);
function SignIn({ onDone, note }) {
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      await Cloud.signIn(email, pw);
      onDone();
    } catch (x) {
      setErr(x.message);
      setBusy(false);
    }
  };
  return h(
    Center,
    null,
    note && h("p", { className: "text-mute" }, note),
    h(
      "form",
      { onSubmit: go, className: "space-y-2.5" },
      h(Field, {
        label: "Email",
        id: "login-email",
        type: "email",
        autoComplete: "username",
        required: true,
        value: email,
        onChange: (e) => setEmail(e.target.value),
      }),
      h(Field, {
        label: "Password",
        id: "login-pw",
        type: "password",
        autoComplete: "current-password",
        required: true,
        value: pw,
        onChange: (e) => setPw(e.target.value),
      }),
      err && h(Err, null, err),
      h("button", { id: "login-go", type: "submit", className: "btn-p", disabled: busy }, busy ? "Signing in" : "Sign in"),
    ),
    h("p", { className: "text-mute" }, "Forgot your password, or need access? Ask the Controller."),
  );
}
function PasswordForm({ onDone }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [msg, setMsg] = useState(null);
  const go = async (e) => {
    e.preventDefault();
    if (a.length < 10) return setMsg(["err", "Use at least 10 characters."]);
    if (a !== b) return setMsg(["err", "The two passwords do not match."]);
    try {
      await Cloud.changePassword(a);
      setMsg(["ok", "Password changed."]);
      setTimeout(onDone, 900);
    } catch (x) {
      setMsg(["err", x.message]);
    }
  };
  const f = (label, id, v, set) =>
    h(Field, { label, id, type: "password", autoComplete: "new-password", value: v, onChange: (e) => set(e.target.value) });
  return h(
    "form",
    { onSubmit: go, className: "space-y-2.5" },
    f("New password", "pw-new", a, setA),
    f("New password again", "pw-again", b, setB),
    msg && (msg[0] === "err" ? h(Err, null, msg[1]) : h("div", { className: "bg-underbg text-under rounded px-3 py-1.5" }, msg[1])),
    h("button", { id: "pw-go", type: "submit", className: "btn-p" }, "Change password"),
  );
}
function Team({ ctx }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState("");
  const [f, setF] = useState({ email: "", name: "", role: "clerk" });
  const run = (p) => p.then((r) => (setList(r), setErr(""), true)).catch((e) => (setErr(e.message), false));
  useEffect(() => {
    run(Cloud.team());
  }, []);
  const roles = Object.keys(ROLES).map((r) => [r, ROLES[r]]);
  const add = async (e) => {
    e.preventDefault();
    if (await run(Cloud.teamSet(f.email, f.name, f.role))) setF({ email: "", name: "", role: "clerk" });
  };
  return h(
    "div",
    { className: "overflow-auto max-w-4xl space-y-3" },
    err && h(Err, null, err),
    h(
      "div",
      { className: "bg-panel border border-line rounded" },
      h(
        "table",
        { className: "tbl" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            ["Name", "Email", "Role", "Login", "Last sign-in", ""].map((t, i) => h("th", { key: i }, t)),
          ),
        ),
        h(
          "tbody",
          null,
          (list || []).map((m) => {
            const me = m.email === ctx.me.email;
            return h(
              "tr",
              { key: m.email, className: "row" },
              h("td", null, h(Edit, { value: m.name, placeholder: "Name", onCommit: (v) => run(Cloud.teamSet(m.email, v, m.role)) })),
              h("td", null, m.email, me && h("span", { className: "text-mute" }, " (you)")),
              h(
                "td",
                null,
                h(Sel, {
                  className: "!w-44",
                  value: m.role,
                  disabled: me,
                  title: "Role for " + m.email,
                  onChange: (v) => run(Cloud.teamSet(m.email, m.name, v)),
                  options: roles,
                }),
              ),
              h("td", null, m.login ? h(Pill, { tone: "under" }, "Created") : h(Pill, { tone: "warn" }, "Not created yet")),
              h("td", { className: "text-mute" }, m.lastSignIn ? new Date(m.lastSignIn).toLocaleString() : "Never"),
              h(
                "td",
                { className: "n" },
                !me &&
                  h(
                    "button",
                    {
                      className: "btn !py-0.5",
                      title: "Remove " + m.email,
                      onClick: () =>
                        ctx.confirm(
                          "Remove " + (m.name || m.email) + "?",
                          "They lose access straight away. Nothing they entered is deleted.",
                          () => run(Cloud.teamRemove(m.email)),
                        ),
                    },
                    h(Icon, { n: "Trash2", s: 12 }),
                  ),
              ),
            );
          }),
          !list && !err && h("tr", null, h("td", { colSpan: 6, className: "text-mute" }, "Loading the team...")),
        ),
      ),
    ),
    h(
      "form",
      { onSubmit: add, className: "flex flex-wrap gap-2 items-end" },
      h(Field, { label: "Name", id: "team-name", value: f.name, onChange: (e) => setF({ ...f, name: e.target.value }) }),
      h(Field, {
        label: "Email",
        id: "team-email",
        type: "email",
        required: true,
        value: f.email,
        onChange: (e) => setF({ ...f, email: e.target.value }),
      }),
      h(
        "label",
        { className: "flex flex-col gap-0.5" },
        "Role",
        h(Sel, {
          id: "team-role",
          className: "inp !py-1.5 !w-44",
          value: f.role,
          onChange: (v) => setF({ ...f, role: v }),
          options: roles,
        }),
      ),
      h("button", { id: "team-add", type: "submit", className: "btn-p" }, h(Icon, { n: "Plus" }), "Add to team"),
    ),
    h(
      "p",
      { className: "text-mute", style: { maxWidth: "80ch" } },
      "Each person needs two things: a place on this list, which sets what they can do, and a login. Create the login in Supabase under Authentication, Users, Add user, with the same email and a temporary password. They can then change it with the Password button at the top of the page.",
    ),
  );
}
const NAV = [
  ["steps", "Month-end steps", "ListChecks"],
  ["import", "Import timesheets", "Upload"],
  ["ledger", "Timesheet ledger", "Table2"],
  ["dashboard", "Overage dashboard", "LayoutDashboard"],
  ["billback", "Billback manager", "Receipt"],
  ["properties", "Properties and budgets", "Building2", "Setup"],
  ["employees", "Employees and rates", "Users"],
  ["rules", "Rules and change log", "Settings"],
];
const route = () => {
  const h = (location.hash || "").replace("#", "");
  return NAV.some((n) => n[0] === h) ? h : "steps";
};
function App({ me, onSignOut }) {
  const shared = !!me;
  const [state, setRaw] = useState(null);
  const [view, setView] = useState(route());
  const [status, setStatus] = useState(["loading", ""]);
  const [roleSel, setRole] = useState(ls.get("om-role", "controller"));
  const [nameSel, setName] = useState(ls.get("om-name", ""));
  const [meNow, setMe] = useState(me);
  const role = shared ? meNow.role : roleSel,
    name = shared ? meNow.name || meNow.email : nameSel;
  const [month, setMonth] = useState("");
  const [week, setWeek] = useState("");
  const [dialog, setDialog] = useState(null);
  const [fileOut, setFileOut] = useState(null);
  const [slim, setSlim] = useState(false);
  const who = { name: name.trim() || ROLES[role], role };
  const whoRef = useRef(who);
  whoRef.current = who;
  useEffect(() => {
    let live = true;
    if (shared) {
      const say = (title2, body) => setDialog({ title: title2, body, ok: "Close" });
      Cloud.start(
        {
          state: (s) => live && setRaw(s),
          status: (a, b) => live && setStatus([a, b || ""]),
          me: (m) => live && setMe((o) => (o.role === m.role && o.name === m.name ? o : m)),
          notice: (t) => live && say("A change was not applied", t),
          refused: (t) => live && say("That change was not saved", t),
          signedOut: () => onSignOut("Your access has been removed. Ask the Controller if that is a mistake."),
        },
        EMPTY_STATE,
      ).then(
        () =>
          live &&
          setRaw((s) => {
            const m = s ? OM.months(s) : [];
            setMonth(m[m.length - 1] || thisMonth());
            return s;
          }),
        (e) => {
          if (!live) return;
          if (e.message === "OM_NOT_MEMBER")
            onSignOut("You are signed in, but not on the team list yet. Ask the Controller to add your email.");
          else setStatus(["failed", e.message]);
        },
      );
      const warn = (e) => Cloud.unsaved() && e.preventDefault();
      const back = () => !document.hidden && Cloud.refresh();
      window.addEventListener("beforeunload", warn);
      document.addEventListener("visibilitychange", back);
      return () => {
        live = false;
        Cloud.stop();
        window.removeEventListener("beforeunload", warn);
        document.removeEventListener("visibilitychange", back);
      };
    }
    store.load().then((s) => {
      if (!live) return;
      let init = s || STARTER();
      for (const U of window.OM_UPDATES || []) {
        if ((init.applied || []).includes(U.id)) continue;
        const { state: ns, report } = OM.applyWorkbookUpdate(init, U);
        const sum = updateSummary(report);
        init = {
          ...ns,
          updateReports: { ...(init.updateReports || {}), [U.id]: { label: U.label, at: new Date().toISOString(), report, seen: false } },
          audit: OM.audit(init, { name: "Claude", role: "controller" }, "Loaded workbook update", U.label + ": " + sum),
        };
      }
      setRaw(init);
      const ms2 = OM.months(init);
      setMonth(ms2[ms2.length - 1] || thisMonth());
      setStatus([store.mode === "memory" ? "memory" : "saved", ""]);
    });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    const f = () => setView(route());
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  const apply = useCallback((fn, opts) => (shared ? Cloud.apply(fn, opts) : setRaw((prev) => fn(prev) || prev)), []);
  useEffect(() => {
    if (state && !shared) store.save(state, (a, b) => setStatus([a, b || ""]));
  }, [state]);
  const update = useCallback(
    (fn, action, detail, opts) =>
      apply((prev) => {
        const next = fn(prev);
        return next === prev ? prev : { ...next, audit: OM.audit(prev, whoRef.current, action, detail) };
      }, opts),
    [apply],
  );
  const go = (v) => {
    setView(v);
    try {
      history.replaceState(null, "", "#" + v);
    } catch (e) {
      location.hash = v;
    }
  };
  const ms = useMemo(() => {
    if (!state) return [];
    const m = OM.months(state);
    return month && !m.includes(month) ? m.concat(month).sort() : m;
  }, [state && state.weeks, month]);
  const wks = useMemo(() => (state && month ? OM.weeksIn(state, month) : []), [state && state.weeks, month]);
  const wk = wks.includes(week) ? week : "";
  const c = useMemo(() => (state && month ? OM.calc(state, month, wk) : null), [state, month, wk]);
  const cm = useMemo(() => (state && month ? (wk ? OM.calc(state, month, "") : c) : null), [state, month, wk, c]);
  const names = useMemo(() => {
    if (!state) return null;
    const e = new Map(state.employees.map((x) => [x.id, x.name])),
      p = new Map(state.properties.map((x) => [x.id, x.name]));
    return { emp: (id) => e.get(id) || "Unknown employee", prop: (id) => p.get(id) || (id ? "Unknown property" : "Not set") };
  }, [state && state.employees, state && state.properties]);
  if (!state || !c)
    return React.createElement(
      "div",
      { className: "h-full flex items-center justify-center text-mute" },
      state
        ? React.createElement(
            "div",
            { className: "text-center" },
            React.createElement("p", { className: "mb-2" }, "No timesheets on file yet."),
          )
        : status[0] === "failed"
          ? React.createElement(
              "div",
              { className: "text-center space-y-2" },
              React.createElement("p", null, "The shared data could not be loaded. " + status[1]),
              React.createElement("button", { className: "btn", onClick: () => location.reload() }, "Try again"),
            )
          : "Loading overage data...",
    );
  const can = {};
  for (const k of Object.keys(CAN)) can[k] = CAN[k].includes(role);
  const locked = ((state.periods || {})[month] || {}).status === "locked";
  const lockedUntil =
    Object.keys(state.periods || {})
      .filter((m) => state.periods[m].status === "locked")
      .sort()
      .pop() || "";
  const ctx = {
    showFile: (f) => setFileOut(f),
    lockedUntil,
    seeUpdate: (id) =>
      setDialog({
        title: state.updateReports[id].label,
        body: React.createElement(UpdateReport, { u: state.updateReports[id] }),
        wide: true,
        ok: "Close",
      }),
    state,
    c,
    cm,
    month,
    week: wk,
    can,
    who,
    names,
    locked,
    go,
    update,
    setState: apply,
    storeMode: shared ? "cloud" : store.mode,
    me: meNow,
    confirm: (title2, body, yes) => setDialog({ title: title2, body, yes }),
    pick: (m, w) => {
      setMonth(m);
      setWeek(w || "");
    },
    reset: () =>
      apply(
        () => ({
          ...STARTER(),
          audit: OM.audit(
            { audit: [] },
            whoRef.current,
            "Reset data",
            window.OM_SEED ? "Back to the September starting data" : "Cleared all data",
          ),
        }),
        { replace: true },
      ),
  };
  const notice = (!shared || can.master) && Object.entries(state.updateReports || {}).find(([, v]) => !v.seen);
  const seeUpdate = (id) =>
    setDialog({
      title: state.updateReports[id].label,
      body: React.createElement(UpdateReport, { u: state.updateReports[id] }),
      wide: true,
      ok: "Close",
    });
  const V = {
    steps: Steps,
    dashboard: Dashboard,
    import: ImportView,
    ledger: Ledger,
    billback: Billback,
    properties: Properties,
    employees: Employees,
    rules: Admin,
  }[view];
  const title = NAV.find((n) => n[0] === view)[1];
  const st = status[0];
  return React.createElement(
    "div",
    { className: "h-full flex" },
    React.createElement(
      "nav",
      { className: "shrink-0 bg-side text-sideink flex flex-col " + (slim ? "w-11" : "w-48"), "aria-label": "Modules" },
      React.createElement(
        "div",
        { className: "px-3 py-2.5 border-b border-white/10 flex items-center gap-2" },
        React.createElement(
          "span",
          {
            className: "w-5 h-5 rounded-sm grid place-items-center font-disp font-bold text-[11px]",
            style: { background: "var(--accent)", color: "var(--side)" },
          },
          "M",
        ),
        !slim &&
          React.createElement(
            "span",
            { className: "font-disp font-semibold text-white leading-4" },
            "Monarch Realty",
            React.createElement("br", null),
            React.createElement("span", { className: "text-sideink font-normal text-xxs uppercase tracking-wider" }, "Staffing overages"),
          ),
      ),
      React.createElement(
        "div",
        { className: "flex-1 py-1" },
        NAV.map(([k, l, ic, sec]) =>
          React.createElement(
            React.Fragment,
            { key: k },
            sec && !slim && React.createElement("div", { className: "px-3 pt-3 pb-1 text-xxs uppercase tracking-wider opacity-60" }, sec),
            sec && slim && React.createElement("div", { className: "border-t border-white/10 my-1" }),
            React.createElement(
              "button",
              {
                id: "nav-" + k,
                title: l,
                onClick: () => go(k),
                className:
                  "w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs " +
                  (view === k ? "bg-white/10 text-white font-semibold" : "hover:bg-white/5"),
                style: view === k ? { boxShadow: "inset 3px 0 0 var(--accent)" } : null,
              },
              React.createElement(Icon, { n: ic, s: 15 }),
              !slim && l,
            ),
          ),
        ),
      ),
      React.createElement(
        "button",
        {
          className: "px-3 py-2 text-left text-xxs hover:bg-white/5 flex items-center gap-2",
          onClick: () => setSlim(!slim),
          title: "Collapse menu",
        },
        React.createElement(Icon, { n: slim ? "ChevronRight" : "ChevronLeft", s: 13 }),
        !slim && "Collapse",
      ),
    ),
    React.createElement(
      "div",
      { className: "flex-1 min-w-0 flex flex-col" },
      React.createElement(
        "header",
        { className: "shrink-0 bg-panel border-b border-line px-3 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1" },
        React.createElement("h1", { className: "font-disp font-semibold text-[15px] mr-2" }, title),
        React.createElement(
          "label",
          { className: "flex items-center gap-1 text-mute" },
          "Month",
          React.createElement(
            "select",
            {
              id: "sel-month",
              className: "inp font-semibold",
              value: month,
              onChange: (e) => {
                setMonth(e.target.value);
                setWeek("");
              },
            },
            ms.map((m) => React.createElement("option", { key: m, value: m }, OM.monthName(m))),
          ),
        ),
        React.createElement(
          "label",
          { className: "flex items-center gap-1 text-mute" },
          "Week ending",
          React.createElement(
            "select",
            { id: "sel-week", className: "inp font-semibold", value: wk, onChange: (e) => setWeek(e.target.value) },
            React.createElement("option", { value: "" }, wks.length === 1 ? "The 1 week loaded" : "All " + wks.length + " weeks"),
            wks.map((w) => React.createElement("option", { key: w, value: w }, OM.fmtWeek(w))),
          ),
        ),
        locked && React.createElement(Pill, { tone: "warn" }, React.createElement(Icon, { n: "Lock", s: 11 }), "Locked"),
        React.createElement(
          "span",
          { className: "ml-auto flex items-center gap-1 text-mute", title: status[1] },
          React.createElement(Icon, {
            n: st === "error" ? "AlertTriangle" : st === "saving" ? "RefreshCw" : st === "memory" ? "CloudOff" : "Check",
            s: 12,
            className: st === "error" ? "text-over" : st === "saved" ? "text-under" : "",
          }),
          st === "saving"
            ? "Saving"
            : st === "error"
              ? shared
                ? "Offline: " + status[1]
                : "Could not save (" + status[1] + ")"
              : st === "memory"
                ? "Changes are not being saved"
                : shared || store.mode === "shared"
                  ? "Saved"
                  : "Saved in this browser",
        ),
        shared &&
          React.createElement(
            "span",
            { className: "flex items-center gap-1.5" },
            React.createElement("span", { id: "me-name", className: "font-semibold", title: meNow.email }, name),
            React.createElement(Pill, { tone: "accent" }, ROLES[role]),
            React.createElement(
              "button",
              {
                id: "me-password",
                className: "btn",
                onClick: () =>
                  setDialog({ title: "Change your password", body: h(PasswordForm, { onDone: () => setDialog(null) }), ok: "Close" }),
              },
              "Password",
            ),
            React.createElement(
              "button",
              {
                id: "me-signout",
                className: "btn",
                onClick: () =>
                  Cloud.unsaved()
                    ? setDialog({
                        title: "Sign out with unsaved changes?",
                        body: "Your last change has not reached the shared database yet and would be lost.",
                        yes: () => onSignOut(""),
                      })
                    : onSignOut(""),
              },
              "Sign out",
            ),
          ),
        !shared &&
          React.createElement(
            "label",
            { className: "flex items-center gap-1 text-mute" },
            "Working as",
            React.createElement(
              "select",
              {
                id: "sel-role",
                className: "inp font-semibold",
                value: role,
                onChange: (e) => {
                  setRole(e.target.value);
                  ls.set("om-role", e.target.value);
                },
              },
              Object.keys(ROLES).map((r) => React.createElement("option", { key: r, value: r }, ROLES[r])),
            ),
          ),
        !shared &&
          React.createElement("input", {
            id: "who-name",
            className: "inp w-28",
            value: name,
            onChange: (e) => {
              setName(e.target.value);
              ls.set("om-name", e.target.value);
            },
            placeholder: "Your name",
            "aria-label": "Your name for the change log",
          }),
      ),
      React.createElement(
        "main",
        { className: "flex-1 min-h-0 p-3 overflow-auto flex flex-col" },
        notice &&
          React.createElement(
            "div",
            { className: "mb-2 bg-accentbg text-accent rounded px-3 py-1.5 flex flex-wrap items-center gap-2 shrink-0" },
            React.createElement(Icon, { n: "Info" }),
            "Loaded pay rates and budgets from the ",
            notice[1].label,
            ": ",
            updateSummary(notice[1].report),
            ".",
            React.createElement("button", { className: "btn ml-auto", onClick: () => seeUpdate(notice[0]) }, "See what changed"),
            React.createElement(
              "button",
              {
                className: "btn",
                onClick: () =>
                  apply((s) => ({
                    ...s,
                    updateReports: { ...s.updateReports, [notice[0]]: { ...s.updateReports[notice[0]], seen: true } },
                  })),
              },
              "Dismiss",
            ),
          ),
        React.createElement("div", { className: "flex-1 min-h-0" }, React.createElement(V, { ctx, seeUpdate })),
      ),
    ),
    fileOut && React.createElement(CopyModal, { file: fileOut, onClose: () => setFileOut(null) }),
    dialog &&
      React.createElement(
        Modal,
        {
          title: dialog.title,
          wide: dialog.wide,
          onClose: () => setDialog(null),
          footer: dialog.ok
            ? React.createElement("button", { className: "btn-p", onClick: () => setDialog(null) }, dialog.ok)
            : React.createElement(
                React.Fragment,
                null,
                React.createElement("button", { className: "btn", onClick: () => setDialog(null) }, "Cancel"),
                React.createElement(
                  "button",
                  {
                    id: "dlg-yes",
                    className: "btn-p",
                    onClick: () => {
                      const y = dialog.yes;
                      setDialog(null);
                      y();
                    },
                  },
                  "Confirm",
                ),
              ),
        },
        typeof dialog.body === "string" ? React.createElement("p", null, dialog.body) : dialog.body,
      ),
  );
}
class Boundary extends React.Component {
  constructor(p) {
    super(p);
    this.state = { err: null };
  }
  static getDerivedStateFromError(err) {
    return { err };
  }
  render() {
    return this.state.err
      ? React.createElement(
          "div",
          { className: "p-6" },
          React.createElement("h1", { className: "font-disp font-semibold text-sm mb-1" }, "Something went wrong on this screen"),
          React.createElement("p", { className: "text-mute mb-2" }, String(this.state.err.message || this.state.err)),
          React.createElement(
            "button",
            {
              className: "btn",
              onClick: () => {
                location.hash = "";
                location.reload();
              },
            },
            "Reload",
          ),
        )
      : this.props.children;
  }
}
// With a database set in config.js, everyone signs in first. Without one, the app keeps its data in this browser.
function Root() {
  const [phase, setPhase] = useState(Cloud.enabled ? "checking" : "local");
  const [note, setNote] = useState("");
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    if (!Cloud.enabled) return;
    Cloud.init((signedIn) => !signedIn && setPhase("out")).then(
      (signedIn) => setPhase(signedIn ? "in" : "out"),
      () => setPhase("out"),
    );
  }, []);
  const signOut = useCallback((why) => {
    setNote(why || "");
    Cloud.signOut()
      .catch(() => {})
      .then(() => setPhase("out"));
  }, []);
  if (phase === "local") return h(App, null);
  if (phase === "checking") return h("div", { className: "h-full flex items-center justify-center text-mute" }, "Loading...");
  if (phase === "out")
    return h(SignIn, {
      note,
      onDone: () => {
        setNote("");
        setVisit((v) => v + 1);
        setPhase("in");
      },
    });
  return h(App, { key: visit, me: { email: "", name: "", role: "none" }, onSignOut: signOut });
}
ReactDOM.createRoot(document.getElementById("root")).render(h(Boundary, null, h(Root)));
