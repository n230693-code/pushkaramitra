const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let db, syncing = false, adminPage = 1, adminPages = 1, deferredInstall = null, searchTimer = null;
const DBNAME = "PushkaraMitraOffline", STORE = "pending", MAX_PHOTO = 8 * 1024 * 1024;

/* ---------- offline queue (IndexedDB) ---------- */
function openDB() { return new Promise((ok, no) => { const r = indexedDB.open(DBNAME, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "localId" }); r.onsuccess = () => { db = r.result; ok(); }; r.onerror = () => no(r.error); }); }
function all() { return new Promise((ok, no) => { if (!db) return ok([]); const r = db.transaction(STORE).objectStore(STORE).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
function put(x) { return new Promise((ok, no) => { const r = db.transaction(STORE, "readwrite").objectStore(STORE).put(x); r.onsuccess = ok; r.onerror = () => no(r.error); }); }
function del(id) { return new Promise((ok, no) => { const r = db.transaction(STORE, "readwrite").objectStore(STORE).delete(id); r.onsuccess = ok; r.onerror = () => no(r.error); }); }

function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function badge(s, cls) { const label = (cls || "").startsWith("p-") ? tm("prioMap", s) : tm("status", s); return `<span class="badge ${cls || ""}">${esc(label)}</span>`; }
function when(iso) { try { return new Date(iso).toLocaleString(LANGS[LANG].speech); } catch (e) { return iso || ""; } }
async function getJSON(url, opts) { const r = await fetch(url, opts); let body = {}; try { body = await r.json(); } catch (e) { } return { r, body }; }

/* ---------- navigation ---------- */
function nav(p) {
  $$(".page").forEach(x => x.classList.toggle("active", x.id === p));
  $$(".nav").forEach(x => x.classList.toggle("active", x.dataset.page === p));
  $("#side").classList.remove("open");
  window.scrollTo(0, 0);
  if (p === "home") loadHome();
  if (p === "admin") checkAdmin();
  if (p === "volunteer") queue();
  window.currentPage = p;
  if (p === "map" && window.loadComplaintMap) setTimeout(loadComplaintMap, 100);
}
$$(".nav").forEach(x => x.onclick = () => nav(x.dataset.page));
$$("[data-go]").forEach(x => x.onclick = () => nav(x.dataset.go));
$("#menu").onclick = () => $("#side").classList.toggle("open");
function network() { const on = navigator.onLine; $("#net").textContent = t(on ? "online" : "offline"); $("#net").className = on ? "online" : "offline"; }

/* ---------- overview (totals come from the server, not from one page of rows) ---------- */
async function loadHome() {
  try {
    const [s, l] = await Promise.all([getJSON("/api/stats"), getJSON("/api/complaints?page=1&per_page=5")]);
    if (!s.r.ok || !l.r.ok) throw new Error("server");
    $("#total").textContent = s.body.total;
    $("#progress").textContent = s.body.in_progress;
    $("#resolved").textContent = s.body.resolved;
    $("#recent").innerHTML = (l.body.items || []).map(x => `<tr><td><b>${esc(x.id)}</b></td><td>${esc(tm("catMap", x.category))}</td><td>${esc(x.location || "—")}</td><td>${badge(x.status)}</td></tr>`).join("") || `<tr><td colspan="4">${esc(t("noComplaints"))}</td></tr>`;
  } catch (e) {
    $("#recent").innerHTML = `<tr><td colspan="4">${esc(t("serverDown"))}</td></tr>`;
  }
}

/* ---------- authority dashboard ---------- */
async function checkAdmin() {
  try {
    const { body } = await getJSON("/api/admin/me");
    $("#adminLogin").hidden = !!body.admin;
    $("#adminPanel").hidden = !body.admin;
    if (body.admin) loadAdmin();
  } catch (e) { $("#adminLogin").hidden = false; $("#loginmsg").textContent = t("noServer"); $("#loginmsg").className = "err"; }
}
$("#loginform").onsubmit = async e => {
  e.preventDefault();
  const msg = $("#loginmsg"); msg.className = ""; msg.textContent = t("signing");
  try {
    const { r, body } = await getJSON("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: $("#adminpw").value }) });
    if (!r.ok) { msg.className = "err"; msg.textContent = body.error || t("signFail"); return; }
    $("#adminpw").value = ""; msg.textContent = ""; checkAdmin();
  } catch (err) { msg.className = "err"; msg.textContent = t("cantReach"); }
};
$("#logout").onclick = async () => { await fetch("/api/admin/logout", { method: "POST" }); checkAdmin(); };

async function loadAdmin() {
  const q = encodeURIComponent($("#search").value.trim()), st = encodeURIComponent($("#filter").value);
  try {
    const { r, body } = await getJSON(`/api/complaints?page=${adminPage}&per_page=25&q=${q}&status=${st}`);
    if (r.status === 401) return checkAdmin();
    if (!r.ok) throw new Error("server");
    adminPages = body.pages || 1;
    if (adminPage > adminPages) { adminPage = adminPages; return loadAdmin(); }
    $("#adminrows").innerHTML = (body.items || []).map(adminRow).join("") || `<tr><td colspan="5">${esc(t("noMatch"))}</td></tr>`;
    $("#pageinfo").textContent = t("page", body.page, adminPages, body.total);
    $("#prev").disabled = body.page <= 1; $("#next").disabled = body.page >= adminPages;
    $$("#adminrows select[data-id]").forEach(s => s.onchange = () => setStatus(s));
  } catch (e) { $("#adminrows").innerHTML = `<tr><td colspan="5">${esc(t("loadFail"))}</td></tr>`; }
}
function adminRow(x) {
  const photo = x.image ? ` · <a href="/uploads/${encodeURIComponent(x.image)}" target="_blank" rel="noopener">${esc(t("viewPhoto"))}</a>` : "";
  const dup = x.possible_duplicate_of ? `<span class="sub">${esc(t("dupOf"))}${esc(x.possible_duplicate_of)}</span>` : "";
  const ai = x.ai_status && x.ai_status !== "not_run" ? `<span class="sub">AI: ${esc(x.ai_status)}</span>` : "";
  const opts = ["Needs review", "Verified", "Assigned", "In Progress", "Resolved", "Closed"].map(s => `<option value="${s}">${esc(tm("status", s))}</option>`).join("");
  return `<tr><td><b>${esc(x.id)}</b><span class="sub">${esc(when(x.created_at))}</span></td>
    <td>${esc(tm("catMap", x.category))}<span class="desc">${esc(x.description)}</span>${dup}${ai}</td>
    <td>${esc(x.location || "—")}${photo}</td>
    <td>${esc(tm("deptMap", x.department))}<br>${badge(x.priority, "p-" + x.priority)}</td>
    <td>${badge(x.status)}<select data-id="${esc(x.id)}" aria-label="${esc(t("updateSt"))}"><option value="">${esc(t("updateSt"))}</option>${opts}</select></td></tr>`;
}
async function setStatus(sel) {
  if (!sel.value) return;
  const { r, body } = await getJSON("/api/complaints/" + encodeURIComponent(sel.dataset.id) + "/status", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: sel.value }) });
  if (r.status === 401) return checkAdmin();
  if (!r.ok) alert(body.error || t("stFail"));
  loadAdmin();
}
$("#search").oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { adminPage = 1; loadAdmin(); }, 300); };
$("#filter").onchange = () => { adminPage = 1; loadAdmin(); };
$("#refresh").onclick = loadAdmin;
$("#prev").onclick = () => { if (adminPage > 1) { adminPage--; loadAdmin(); } };
$("#next").onclick = () => { if (adminPage < adminPages) { adminPage++; loadAdmin(); } };

/* ---------- GPS ---------- */
function resetGps() { $("#form [name=latitude]").value = ""; $("#form [name=longitude]").value = ""; $("#gpsmsg").textContent = t("gpsNo"); }
function captureLiveLocation() {
  return new Promise(resolve => {
    if (!navigator.geolocation) { $("#gpsmsg").textContent = t("gpsNone"); resolve(false); return; }
    $("#gpsmsg").textContent = "Getting current location…";
    navigator.geolocation.getCurrentPosition(p => {
      $("#form [name=latitude]").value = p.coords.latitude;
      $("#form [name=longitude]").value = p.coords.longitude;
      const acc = Math.round(p.coords.accuracy);
      $("#gpsmsg").textContent = t("gpsOk", acc) + (acc > 100 ? t("gpsLow") : "");
      resolve(true);
    }, () => { $("#gpsmsg").textContent = "Location permission unavailable. Report will continue without GPS."; resolve(false); },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 });
  });
}
$("#gps").onclick = () => { captureLiveLocation(); };

/* ---------- submitting / syncing ---------- */
// The project workflow uses a configurable server cap (default 50,000 unresolved reports).
// When offline or at capacity, retain the report in IndexedDB and run this lightweight
// local screening. It is a demo rule set, not a trained/validated AI model.
async function serverCapacityAvailable() {
  const { r, body } = await getJSON("/api/health");
  if (!r.ok) throw new Error("Cannot check server capacity");
  return body.capacity_available !== false;
}
function localRiskLevel(x) {
  const text = ((x.category || "") + " " + (x.description || "")).toLowerCase();
  const urgent = ["unconscious","not breathing","severe bleeding","major accident","seriously injured",
    "drowning","trapped","gas leak","building collapse","fire spreading","electric shock","live wire","collapse"];
  if (urgent.some(k => text.includes(k))) return "high";
  return "normal";
}
function showRiskAction(level, savedLocally, hasPhoto) {
  const box = $("#riskAction");
  if (!box) return;
  box.hidden = false;
  if (level === "high") {
    box.className = "risk-action high";
    box.innerHTML = `<h3>🚨 High-risk warning detected</h3><p>The automatic screening found possible immediate danger in the complaint details. Contact the help service now if anyone may be in danger.</p><a class="sos-call" href="tel:112">SOS — Call Help Service (112)</a><small class="risk-note">Tap to open your phone dialler and confirm the call. This website does not automatically call or send your GPS to the helpline. Do not wait for this screening in a real emergency.</small>${savedLocally ? '<small class="risk-note">Your report, available GPS coordinates and selected photo are saved on this device for later upload.</small>' : ''}`;
  } else {
    box.className = "risk-action";
    box.innerHTML = `<h3>Normal risk result</h3><p>Please try again after some time if the problem continues or becomes more serious. Your complaint is not rejected.</p>${savedLocally ? '<small class="risk-note">Your report, available GPS coordinates and selected photo are saved on this device for later upload. It has not yet been accepted by the authorities.</small>' : ''}${hasPhoto ? '<small class="risk-note">Photo-based AI verification will run on the server after upload if a trained image model is configured.</small>' : ''}`;
  }
}
function makeLocal(form) {
  const f = new FormData(form), photo = f.get("photo");
  return { localId: "PM-LOCAL-" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase(), category: f.get("category"), description: f.get("description"), location: f.get("location"), reporter_type: f.get("reporter_type"), latitude: f.get("latitude"), longitude: f.get("longitude"), photo: photo && photo.size ? photo : null, status: "Waiting to sync" };
}
// Resolves with the server's JSON. Rejects with err.validation=true for problems retrying cannot fix (4xx).
async function send(x) {
  const f = new FormData();
  ["category", "description", "location", "reporter_type", "latitude", "longitude"].forEach(k => f.append(k, x[k] || ""));
  f.append("client_ref", x.localId); // lets the server ignore a retry of a report it already stored
  if (x.photo) f.append("photo", x.photo, x.photo.name || "evidence.jpg");
  const r = await fetch("/api/complaints", { method: "POST", body: f }); // network failure -> TypeError (retryable)
  let body = {}; try { body = await r.json(); } catch (e) { }
  if (r.ok) return body;
  const err = new Error(body.error || ("Server error (" + r.status + ")"));
  err.validation = r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429;
  throw err;
}
function showResult(result) {
  const dup = result.possible_duplicate ? `<br>${esc(t("dupNear", result.possible_duplicate.id, result.possible_duplicate.distance_m))}` : "";
  $("#message").className = "ok";
  $("#message").innerHTML = `<b>${esc(t("sent"))}</b><br>${esc(t("refId"))}: <b>${esc(result.id)}</b><br>${esc(t("dept"))}: ${esc(tm("deptMap", result.department))} · ${esc(t("prio"))}: ${esc(tm("prioMap", result.priority))}<br>${esc(t("humanReview"))}${dup}<div class="accept-qr"><b>Complaint accepted — scan to track</b><br><img src="/api/complaints/${encodeURIComponent(result.id)}/qr.png" alt="QR code for complaint ${esc(result.id)}"><small>Keep this QR code and complaint ID for future status updates.</small></div>`;
  window.lastComplaintId = result.id;
  const level = result.risk_level === "high" ? "high" : "normal";
  showRiskAction(level, false);
  window.dispatchEvent(new CustomEvent("pm:sent", { detail: result }));
}
$("#form").onsubmit = async e => {
  e.preventDefault();
  const form = e.currentTarget; if (!form.reportValidity()) return;
  const msg = $("#message"), btn = form.querySelector(".primary"); msg.className = "";
  $("#riskAction").hidden = true; $("#riskAction").innerHTML = "";
  btn.disabled = true;
  // Ask for a fresh GPS fix automatically at submission; the citizen may deny permission.
  await captureLiveLocation();
  const x = makeLocal(form);
  if (x.photo && x.photo.size > MAX_PHOTO) { msg.className = "err"; msg.textContent = t("bigPhoto"); btn.disabled = false; return; }
  try {
    if (!navigator.onLine) throw new TypeError("offline");
    // Check server's configured active-report cap before upload.
    const capacityOk = await serverCapacityAvailable();
    if (!capacityOk) {
      await put(x);
      msg.className = "ok";
      msg.innerHTML = `<b>Server capacity reached (50,000 active reports).</b><br>Your complaint details, current GPS fix (if permission was granted) and selected image are saved on this device. Automatic local text-risk screening will run now; upload will retry when capacity is available. This is not yet an authority-accepted complaint.`;
      showRiskAction(localRiskLevel(x), true, !!x.photo);
      window.dispatchEvent(new CustomEvent("pm:queued", { detail: x }));
      form.reset(); resetGps();
    } else {
      showResult(await send(x));
      form.reset(); resetGps();
    }
  } catch (err) {
    if (err.validation) { msg.className = "err"; msg.textContent = err.message; }
    else {
      try {
        await put(x);
        msg.className = "ok";
        msg.innerHTML = `<b>${esc(t(navigator.onLine ? "savedSrv" : "savedOff"))}</b><br>${esc(t("tempRef"))}: <b>${esc(x.localId)}</b><br>${esc(t(navigator.onLine ? "autoUp" : "keepData"))}<br>Current GPS (if permitted) and selected photo are retained on this device. Local screening checks complaint text; photo AI verification requires a configured server model after upload.`;
        showRiskAction(localRiskLevel(x), true, !!x.photo);
        window.dispatchEvent(new CustomEvent("pm:queued", { detail: x }));
        form.reset(); resetGps();
      } catch (storeErr) { msg.className = "err"; msg.textContent = t("saveFail"); }
    }
  } finally { btn.disabled = false; await counts(); await queue(); loadHome(); }
};
async function counts() { const n = (await all()).length; $("#pending").textContent = n; $("#pendingLabel").textContent = t("pending", n); }
async function queue() {
  const a = await all();
  $("#queue").innerHTML = a.length ? a.map(x => `<div class="qitem"><div><b>${esc(x.localId)}</b> · ${esc(tm("catMap", x.category))}<br><small>${esc(x.location || t("noLm"))} · ${x.error ? '<span class="err">' + esc(t("rejected")) + esc(x.error) + "</span>" : esc(t("waiting"))}</small></div>${x.error ? `<button data-discard="${esc(x.localId)}">${esc(t("discard"))}</button>` : ""}</div>`).join("") : esc(t("noQueue"));
  $$("[data-discard]").forEach(b => b.onclick = async () => { await del(b.dataset.discard); await counts(); await queue(); });
}
async function sync() {
  if (syncing || !navigator.onLine || !db) return;
  syncing = true;
  try {
    for (const x of await all()) {
      if (x.error) continue;
      try { await send(x); await del(x.localId); }
      catch (e) { if (e.validation) { x.error = e.message; await put(x); } else break; } // retry later on network/5xx errors
    }
  } finally { syncing = false; }
  await counts(); await queue(); loadHome();
}

/* ---------- tracking ---------- */
$("#trackform").onsubmit = async e => {
  e.preventDefault();
  const id = $("#trackid").value.trim().toUpperCase(), out = $("#trackresult");
  if ((id.startsWith("PM-LOCAL") || id.startsWith("CW-LOCAL"))) { out.textContent = t("tempId"); return; }
  try {
    const { r, body: x } = await getJSON("/api/complaints/" + encodeURIComponent(id));
    if (!r.ok) { out.textContent = t("notFound"); return; }
    window.lastTracked = x; window.dispatchEvent(new CustomEvent("pm:tracked", { detail: x }));
    const hist = (x.history || []).map(h => `<li>${esc(tm("status", h.status))} — ${esc(when(h.changed_at))}</li>`).join("");
    out.innerHTML = `<b>${esc(x.id)}</b><p>${esc(tm("catMap", x.category))} · ${esc(x.location || t("noLm"))}</p><p>${esc(t("stLbl"))}: ${badge(x.status)}</p><p>${esc(t("deptLbl"))}: ${esc(tm("deptMap", x.department))}</p>${hist ? `<ul class="timeline">${hist}</ul>` : ""}`;
  } catch (err) { out.textContent = t("needNet"); }
};


/* ---------- language ---------- */
function applyLang() {
  document.documentElement.lang = LANG;
  document.title = t("appName");
  $$("[data-i18n]").forEach(e => e.textContent = t(e.dataset.i18n));
  $$("[data-i18n-html]").forEach(e => e.innerHTML = t(e.dataset.i18nHtml));
  $$("[data-i18n-ph]").forEach(e => e.placeholder = t(e.dataset.i18nPh));
  $$("[data-i18n-aria]").forEach(e => { e.setAttribute("aria-label", t(e.dataset.i18nAria)); e.title = t(e.dataset.i18nAria); });
  $$("option[data-cat]").forEach(o => o.textContent = tm("catMap", o.dataset.cat));
  $$("option[data-st]").forEach(o => o.textContent = tm("status", o.dataset.st));
  $$("[data-setlang]").forEach(b => b.classList.toggle("on", b.dataset.setlang === LANG && !b.closest(".langgate")));
  if (!$("#form [name=latitude]").value) $("#gpsmsg").textContent = t("gpsNo");
  network(); if (db) { counts(); queue(); }
  loadHome();
  if (!$("#adminPanel").hidden) loadAdmin();
  if (window.complaintMapRefresh) window.complaintMapRefresh();
  window.dispatchEvent(new CustomEvent("pm:lang"));
}
function setLang(l, silent) {
  if (!LANGS[l]) return;
  LANG = l; try { localStorage.setItem("pm_lang", l); } catch (e) { }
  $("#langGate").hidden = true;
  applyLang();
  if (!silent) window.dispatchEvent(new CustomEvent("pm:langchosen"));
}
$$("[data-setlang]").forEach(b => b.onclick = ev => { if (ev.target.closest("[data-say]")) return; setLang(b.dataset.setlang); });
// category tiles on the home page jump to the form with that problem already selected
$$("[data-presel]").forEach(x => x.addEventListener("click", () => { $("#form [name=category]").value = x.dataset.presel; }));

/* ---------- install prompt ---------- */
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredInstall = e; $("#install").hidden = false; });
$("#install").onclick = async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $("#install").hidden = true; };
window.addEventListener("appinstalled", () => { $("#install").hidden = true; });

window.addEventListener("online", () => { network(); sync(); });
window.addEventListener("offline", network);
(async () => {
  let chosen = false; try { chosen = !!localStorage.getItem("pm_lang"); } catch (e) { }
  applyLang();
  if (!chosen) $("#langGate").hidden = false;
  network();
  try { await openDB(); await counts(); await queue(); } catch (e) { $("#message").textContent = "Offline browser storage unavailable."; }
  await loadHome();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(console.warn);
  sync();
})();


// QR-code deep link: open the tracking page with the accepted complaint ID prefilled.
(function openTrackedComplaintFromQr() {
  const params = new URLSearchParams(window.location.search);
  const id = params.get("track");
  if (!id) return;
  const field = document.querySelector("#trackid");
  const form = document.querySelector("#trackform");
  if (!field || !form) return;
  field.value = id.toUpperCase();
  if (typeof nav === "function") nav("track");
  form.requestSubmit();
})();
