(() => {
  const DATA = JSON.parse(document.getElementById("data").textContent);
  const surface = document.querySelector(".surface");
  const wrap = document.querySelector(".surface-wrap");
  const digital = document.querySelector(".digital");
  const filters = [...document.querySelectorAll(".flt")];
  const objs = [...document.querySelectorAll(".obj")];
  const overlay = document.querySelector(".overlay");
  const body = overlay.querySelector(".overlay-body");
  const putback = overlay.querySelector(".putback");
  const mobile = window.matchMedia("(max-width: 520px)");
  const MODES = { all: "everything", reading: "reading", tbr: "to read", read: "finished" };
  let mode = "all";

  // ---------- filters ----------
  function geometry(o, d) {
    const on = mode === "all" || (mode === "reading" && d.st === "reading") || (mode === "tbr" && d.st === "to read") || (mode === "read" && d.st === "finished");
    let x = d.x, y = d.y, w = d.w, h = d.h, r = d.r, sc = 1, z = d.z;
    if (on && mode === "reading" && d.read) ({ x, y, r } = d.read), (sc = 1.35), (z = 900);
    if (on && mode === "tbr" && d.pile) ({ x, y, w, h, r, z } = d.pile);
    if (on && mode === "read" && d.grid) ({ x, y, r } = d.grid);
    return { on, x, y, w, h, r, sc, z };
  }

  function apply() {
    surface.dataset.mode = mode;
    let bottom = mode === "read" ? 0 : DATA.surfaceH;
    for (const o of objs) {
      const d = DATA.objects[o.dataset.key];
      const g = geometry(o, d);
      o.classList.toggle("on", g.on && mode !== "all");
      o.classList.toggle("off", !g.on);
      o.tabIndex = g.on ? 0 : -1;
      o.setAttribute("aria-hidden", g.on ? "false" : "true");
      if (mobile.matches) { o.style.opacity = ""; continue; }
      o.style.left = g.x + "px";
      o.style.top = g.y + "px";
      o.style.width = g.w + "px";
      o.style.height = g.h + "px";
      o.style.transform = `rotate(${g.r}deg) scale(${g.sc})`;
      o.style.zIndex = g.z;
      o.style.opacity = g.on ? 1 : mode === "read" ? 0 : 0.08; // the finished grid gets a clean page
      if (g.on) bottom = Math.max(bottom, g.y + g.h * g.sc + 40);
    }
    digital.hidden = mode !== "read";
    filters.forEach((f) => f.setAttribute("aria-pressed", String(f.dataset.mode === mode)));
    fit(bottom);
  }

  // scale the 1144px surface down on narrower screens
  let lastBottom = DATA.surfaceH;
  function fit(bottom = lastBottom) {
    lastBottom = bottom;
    if (mobile.matches) { surface.style.transform = ""; wrap.style.height = ""; return; }
    const k = Math.min(1, wrap.clientWidth / DATA.W);
    surface.style.transform = k < 1 ? `scale(${k})` : "";
    surface.style.height = bottom + "px";
    wrap.style.height = Math.ceil(bottom * k) + "px";
  }

  function setMode(m, push = true) {
    if (!MODES[m]) m = "all";
    mode = m;
    apply();
    if (push) history.replaceState(null, "", m === "all" ? location.pathname : "#" + m);
  }
  filters.forEach((f) => f.addEventListener("click", () => setMode(f.dataset.mode)));
  window.addEventListener("resize", () => fit());
  mobile.addEventListener("change", () => { objs.forEach((o) => o.removeAttribute("style")); location.reload(); });

  // ---------- overlay ----------
  let lastFocus = null;
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const STATUS = { reading: ["currently reading", "READING"], "to read": ["to read", "TO READ"], finished: ["finished", "FINISHED"] };

  function coverHtml(m, k, tape, rot = -2) {
    const w = Math.round(m.w * k), h = Math.round(m.h * k);
    const shadow = m.single ? "2px 3px 0 rgba(0,0,0,.14)" : "4px 4px 0 0 #f4f1ea, 4px 4px 0 1px #b3ab9a, 6px 7px 0 1px rgba(0,0,0,.13)";
    const pic = m.img
      ? `<img class="cover" src="${esc(m.img)}" alt="Cover of ${esc(m.t)}" style="box-shadow:${shadow}">`
      : `<div class="cover blank" style="position:absolute;inset:0;background:${m.sp};color:${m.spf};box-shadow:${shadow}"><span>${esc(m.t)}</span><em>${esc(m.a)}</em></div>`;
    return `<div class="big" style="width:${w}px;height:${h}px;transform:rotate(${rot}deg)">${pic}${m.single ? '<div class="bag"></div>' : ""}${tape ? '<div class="tape" aria-hidden="true"></div>' : ""}</div>`;
  }

  function card(m, backTo) {
    const [label, stamp] = STATUS[m.st] || ["", ""];
    const fmt = m.single ? "single issue, bagged" : m.fmt;
    const edition = m.isbn ? `ISBN ${m.isbn}` : m.edition || "—";
    body.innerHTML = `
      ${backTo ? `<div style="width:100%"><button class="back" type="button">← back to the stack</button></div>` : ""}
      ${coverHtml(m, 1.5, true)}
      <div class="ruled">
        <div class="head mono"><span>LIBRARY CARD</span><span>EARMARKED</span></div>
        <div class="title">${esc(m.t)}</div>
        ${m.a ? `<div class="by">${esc(m.a)}</div>` : ""}
        <div class="rows mono">
          <span>FORMAT</span><span>${esc(fmt)}</span>
          <span>EDITION</span><span>${esc(edition)}</span>
          <span>STATUS</span><span>${esc(label)}</span>
        </div>
        ${m.note ? `<div class="hand">${esc(m.note)}</div>` : ""}
        <div class="stamp mono">${stamp}</div>
      </div>`;
    overlay.setAttribute("aria-label", `Library card: ${m.t}`);
    if (backTo) body.querySelector(".back").addEventListener("click", () => { stack(backTo); putback.focus(); });
  }

  function stack(d) {
    const n = d.members.length;
    body.innerHTML = `<div class="issues">
      <h2>${esc(d.series)}<span class="mono">×${n}</span></h2>
      <div class="issue-grid">${d.members.map((m, i) => `
        <button class="issue" type="button" data-i="${i}" aria-label="${esc(m.t)}">
          <span class="pic">${coverHtml(m, 0.95, false, ((i % 3) - 1) * 1.5)}</span>
          <span class="cap mono">${esc(m.t)}</span>
        </button>`).join("")}
      </div></div>`;
    overlay.setAttribute("aria-label", `${d.series}, ${n} issues`);
    body.querySelectorAll(".issue").forEach((b) => b.addEventListener("click", () => { card(d.members[+b.dataset.i], d); putback.focus(); }));
  }

  function open(d) {
    lastFocus = document.activeElement;
    if (d.kind === "stack" && d.members.length > 1) stack(d); else card(d.members[0]);
    overlay.hidden = false;
    document.body.style.overflow = "hidden";
    overlay.scrollTop = 0;
    putback.focus();
  }
  function close() {
    overlay.hidden = true;
    body.innerHTML = "";
    document.body.style.overflow = "";
    if (lastFocus) lastFocus.focus();
  }
  objs.forEach((o) => o.addEventListener("click", () => open(DATA.objects[o.dataset.key])));
  putback.addEventListener("click", close);
  // listen on the whole page: clicking inside a card or "back to the stack" can drop focus to <body>
  document.addEventListener("keydown", (e) => {
    if (overlay.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key === "Tab") {
      const f = [...overlay.querySelectorAll("button")];
      const i = f.indexOf(document.activeElement);
      if (i < 0) { e.preventDefault(); f[0].focus(); }
      else if (e.shiftKey && i === 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  });

  // ---------- reader counter ----------
  // A real count of visitors, kept by the free Abacus counter (no account, no cookies).
  // Each browser is counted once and remembers its number; local previews only read it.
  (function counter() {
    const el = document.querySelector(".digits");
    if (!el) return;
    const URL_BASE = "https://abacus.jasoncameron.dev", NS = "em-04228b4a", KEY = "readers", STORE = "earmarked:reader";
    const show = (n) => { el.textContent = String(n).padStart(6, "0"); };
    let mine = null;
    try { mine = localStorage.getItem(STORE); } catch {}
    if (mine) return show(mine);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.protocol === "file:";
    fetch(`${URL_BASE}/${local ? "get" : "hit"}/${NS}/${KEY}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j) => {
        if (!Number.isFinite(j.value)) return;
        show(j.value);
        if (!local) try { localStorage.setItem(STORE, String(j.value)); } catch {}
      })
      .catch(() => {}); // if the counter is unreachable the dots simply stay
  })();

  // ---------- go ----------
  const initial = location.hash.slice(1);
  if (MODES[initial]) setMode(initial, false); else apply();
  requestAnimationFrame(() => document.body.classList.add("ready"));
})();
