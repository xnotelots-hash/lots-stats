/* ============================================================
   LotsCopy Stats — frontend logic (vanilla JS, no dependencies)
   ============================================================ */
(function () {
  "use strict";

  var cfg = window.LOTS_CONFIG || {};
  var configured =
    typeof cfg.SUPABASE_URL === "string" &&
    cfg.SUPABASE_URL.indexOf("YOUR-") === -1 &&
    cfg.SUPABASE_URL.indexOf("http") === 0 &&
    typeof cfg.SUPABASE_PUBLISHABLE_KEY === "string" &&
    cfg.SUPABASE_PUBLISHABLE_KEY.indexOf("YOUR-") === -1 &&
    cfg.SUPABASE_PUBLISHABLE_KEY.length > 20;

  var TOKEN_KEY = "lotstats_token";
  var EXP_KEY = "lotstats_exp";

  var lotFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  var intFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

  var state = {
    token: null,
    channels: [],
    selected: null,
    overviewSeq: 0,
    accountsSeq: 0,
    loadingCount: 0
  };

  // ---------- tiny DOM helpers ----------
  var allowedChannels = Array.isArray(cfg.ALLOWED_CHANNELS)
    ? cfg.ALLOWED_CHANNELS.map(function (v) { return Number(v); }).filter(function (v) { return isFinite(v); })
    : [];
  function channelTitle(ch) {
    var names = cfg.CHANNEL_NAMES || {};
    return names[String(ch)] || names[ch] || ("Channel " + ch);
  }
  function $(id) { return document.getElementById(id); }
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function show(node) { if (node) node.classList.remove("hidden"); }
  function hide(node) { if (node) node.classList.add("hidden"); }
  function fmtLot(v) { var n = Number(v); return lotFmt.format(isFinite(n) ? n : 0); }
  function fmtInt(v) { var n = Number(v); return intFmt.format(isFinite(n) ? n : 0); }

  var toastTimer = null;
  function toast(msg, type) {
    var t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.className = "toast" + (type ? " " + type : "");
    show(t);
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { hide(t); }, 3200);
  }

  function setLoading(on) {
    if (on) {
      state.loadingCount++;
      show($("loadingOverlay"));
    } else {
      state.loadingCount = Math.max(0, state.loadingCount - 1);
      if (state.loadingCount === 0) hide($("loadingOverlay"));
    }
  }

  // ---------- RPC ----------
  // New Supabase publishable keys (sb_publishable_...) are opaque, not JWTs:
  // send them on the "apikey" header only. Legacy anon JWT keys go on both headers.
  function apiHeaders(key) {
    var h = { "apikey": key };
    if (key.indexOf("sb_") !== 0) h["Authorization"] = "Bearer " + key;
    return h;
  }
  function rpc(fn, body) {
    if (!configured) return Promise.reject(new Error("CONFIG_MISSING"));
    var url = cfg.SUPABASE_URL.replace(/\/+$/, "") + "/rest/v1/rpc/" + fn;
    var headers = apiHeaders(cfg.SUPABASE_PUBLISHABLE_KEY);
    headers["Content-Type"] = "application/json";
    return fetch(url, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(body || {})
    }).catch(function () {
      throw new Error("NETWORK");
    }).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { /* ignore */ }
        if (!res.ok) {
          var m = data && (data.message || data.error_description || data.error);
          var err = new Error(m || ("HTTP " + res.status));
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  function errorText(e) {
    var code = (e && e.message) || "";
    if (code === "CONFIG_MISSING") return "ยังไม่ได้ตั้งค่า Supabase ในไฟล์ config.js";
    if (code === "NETWORK") return "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่อีกครั้ง";
    if (code === "wrong_password") return "รหัสผ่านไม่ถูกต้อง";
    if (code === "unauthorized") return "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่";
    if (code === "bad_date_range") return "วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด";
    if (code === "bad_channel") return "Channel ไม่ถูกต้อง";
    if (code === "password_too_short") return "รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร";
    return "เกิดข้อผิดพลาด: " + (code || "unknown");
  }

  // ---------- session ----------
  function saveSession(token, expiresAt) {
    state.token = token;
    try {
      sessionStorage.setItem(TOKEN_KEY, token);
      sessionStorage.setItem(EXP_KEY, expiresAt || "");
    } catch (e) { /* ignore */ }
  }
  function clearSession() {
    state.token = null;
    state.channels = [];
    state.selected = null;
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(EXP_KEY);
    } catch (e) { /* ignore */ }
  }
  function restoreSession() {
    var token = null, exp = null;
    try {
      token = sessionStorage.getItem(TOKEN_KEY);
      exp = sessionStorage.getItem(EXP_KEY);
    } catch (e) { /* ignore */ }
    if (!token) return false;
    if (exp) {
      var t = new Date(exp).getTime();
      if (isFinite(t) && t <= Date.now()) {
        clearSession();
        return false;
      }
    }
    state.token = token;
    return true;
  }

  // ---------- views ----------
  function showLogin(message) {
    hide($("appView"));
    show($("loginView"));
    var le = $("loginError");
    if (message) {
      le.textContent = message;
      show(le);
    } else {
      hide(le);
    }
    var pw = $("loginPassword");
    if (pw) { pw.value = ""; setTimeout(function () { pw.focus(); }, 30); }
  }

  function showApp() {
    hide($("loginView"));
    show($("appView"));
  }

  function logout(message) {
    clearSession();
    hide($("accountsSection"));
    $("channelCards").innerHTML = "";
    showLogin(message || "");
  }

  // ---------- filters (site input: dd/mm/yyyy; backend receives yyyy-mm-dd) ----------
  function parseDateInput(raw) {
    var s = String(raw || "").trim();
    if (!s) return { ok: true, iso: null, display: "" };
    var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
    if (!m) return { ok: false, error: "รูปแบบวันที่ต้องเป็น dd/mm/yyyy เช่น 31/12/2026" };
    var d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d)
      return { ok: false, error: "วันที่ไม่ถูกต้อง: " + s };
    return { ok: true, iso: m[3] + "-" + m[2] + "-" + m[1], display: s };
  }
  function readFilters() {
    var a = parseDateInput($("dateFrom").value);
    var b = parseDateInput($("dateTo").value);
    if (!a.ok) return { ok: false, error: a.error };
    if (!b.ok) return { ok: false, error: b.error };
    return {
      ok: true,
      from: a.iso,
      to: b.iso,
      fromText: a.display,
      toText: b.display
    };
  }
  function updateRangeLabel(f) {
    var label = $("rangeLabel");
    if (!f.fromText && !f.toText) label.textContent = "ทั้งหมด";
    else if (f.fromText && f.toText) label.textContent = f.fromText + " ถึง " + f.toText;
    else if (f.fromText) label.textContent = "ตั้งแต่ " + f.fromText;
    else label.textContent = "ถึง " + f.toText;
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function toDisplayDate(d) {
    return pad2(d.getDate()) + "/" + pad2(d.getMonth() + 1) + "/" + d.getFullYear();
  }
  // Default range: Monday - Friday of the previous week (based on local date).
  function getLastWeekRange() {
    var now = new Date();
    var day = now.getDay(); // 0 = Sunday ... 6 = Saturday
    var mondayThis = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((day + 6) % 7));
    var mondayLast = new Date(mondayThis.getFullYear(), mondayThis.getMonth(), mondayThis.getDate() - 7);
    var fridayLast = new Date(mondayLast.getFullYear(), mondayLast.getMonth(), mondayLast.getDate() + 4);
    return { from: toDisplayDate(mondayLast), to: toDisplayDate(fridayLast) };
  }
  function setLastWeekRange() {
    var r = getLastWeekRange();
    $("dateFrom").value = r.from;
    $("dateTo").value = r.to;
    showFilterError("");
  }
  function displayFromIso(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    return m ? (m[3] + "/" + m[2] + "/" + m[1]) : "";
  }
  function openCalendar(textId, pickerId) {
    var txt = $(textId), pk = $(pickerId);
    if (!txt || !pk) return;
    var p = parseDateInput(txt.value);
    pk.value = (p.ok && p.iso) ? p.iso : "";
    if (typeof pk.showPicker === "function") {
      try { pk.showPicker(); return; } catch (e) { /* fall through */ }
    }
    // Fallback for browsers without showPicker(): focus + click the native date field
    pk.style.pointerEvents = "auto";
    pk.focus();
    pk.click();
    pk.style.pointerEvents = "none";
  }
  function maskDateInput(inp) {
    var digits = String(inp.value || "").replace(/\D/g, "").slice(0, 8);
    var out = digits;
    if (digits.length > 4) out = digits.slice(0, 2) + "/" + digits.slice(2, 4) + "/" + digits.slice(4);
    else if (digits.length > 2) out = digits.slice(0, 2) + "/" + digits.slice(2);
    if (inp.value !== out) inp.value = out;
  }
  function showFilterError(msg) {
    var box = $("filterError");
    if (msg) { box.textContent = msg; show(box); }
    else hide(box);
  }

  // ---------- dashboard ----------
  function loadDashboard() {
    var f = readFilters();
    if (!f.ok) {
      showFilterError(f.error);
      return Promise.resolve();
    }
    if (f.from && f.to && f.from > f.to) {
      showFilterError("วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด");
      return Promise.resolve();
    }
    showFilterError("");
    updateRangeLabel(f);

    var seq = ++state.overviewSeq;
    setLoading(true);

    return rpc("stats_overview", {
      p_token: state.token,
      p_from: f.from,
      p_to: f.to
    }).then(function (data) {
      if (seq !== state.overviewSeq) return;
      if (!data || data.ok !== true) {
        if (data && data.error === "unauthorized") { logout("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่"); return; }
        throw new Error((data && data.error) || "overview_failed");
      }
      var rawChannels = Array.isArray(data.channels) ? data.channels : [];
      if (allowedChannels.length) {
        var byCh = {};
        rawChannels.forEach(function (c) { byCh[Number(c.channel)] = c; });
        state.channels = allowedChannels.map(function (ch) {
          return byCh[Number(ch)] || { channel: Number(ch), total_lots: 0, accounts: 0, deals: 0 };
        });
      } else {
        state.channels = rawChannels;
      }
      var exists = state.selected !== null && state.channels.some(function (c) {
        return Number(c.channel) === Number(state.selected);
      });
      if (!exists) {
        state.selected = state.channels.length ? Number(state.channels[0].channel) : null;
      }
      renderOverview();
      if (state.selected === null) {
        hide($("accountsSection"));
        return;
      }
      return loadAccounts(state.selected, f);
    }).catch(function (e) {
      if (seq !== state.overviewSeq) return;
      showFilterError(errorText(e));
    }).finally(function () {
      setLoading(false);
    });
  }

  function renderOverview() {
    var channels = state.channels.slice().sort(function (a, b) {
      return Number(a.channel) - Number(b.channel);
    });

    var totalLots = 0, totalAccounts = 0, totalDeals = 0;
    channels.forEach(function (c) {
      totalLots += Number(c.total_lots || 0);
      totalAccounts += Number(c.accounts || 0);
      totalDeals += Number(c.deals || 0);
    });

    $("overallLots").textContent = fmtLot(totalLots);
    $("overallAccounts").textContent = fmtInt(totalAccounts);
    $("overallDeals").textContent = fmtInt(totalDeals);
    $("overallChannels").textContent = fmtInt(channels.length);
    $("overallLotsSub").textContent = channels.length ? ("รวม " + channels.length + " Channel") : "ทุก Channel";

    var wrap = $("channelCards");
    wrap.innerHTML = "";

    if (!channels.length) {
      show($("channelEmpty"));
      hide($("accountsSection"));
      return;
    }
    hide($("channelEmpty"));

    channels.forEach(function (c) {
      var ch = Number(c.channel);
      var card = el("button", "channel-card" + (String(ch) === String(state.selected) ? " active" : ""));
      card.type = "button";
      card.setAttribute("data-channel", String(ch));

      var top = el("div", "channel-top");
      var titleWrap = el("div", "channel-title-wrap");
      titleWrap.appendChild(el("span", "channel-name", channelTitle(ch)));
      if (channelTitle(ch) !== ("Channel " + ch))
        titleWrap.appendChild(el("span", "channel-code", "Channel " + ch));
      top.appendChild(titleWrap);
      top.appendChild(el("span", "channel-dot"));
      card.appendChild(top);

      var lots = el("div", "channel-lots");
      lots.appendChild(document.createTextNode(fmtLot(c.total_lots)));
      lots.appendChild(el("small", null, "Lot"));
      card.appendChild(lots);

      var meta = el("div", "channel-meta");
      var m1 = el("span");
      m1.appendChild(el("b", null, fmtInt(c.accounts)));
      m1.appendChild(document.createTextNode(" พอร์ต"));
      var m2 = el("span");
      m2.appendChild(el("b", null, fmtInt(c.deals)));
      m2.appendChild(document.createTextNode(" ไม้นับ"));
      meta.appendChild(m1);
      meta.appendChild(m2);
      card.appendChild(meta);

      card.addEventListener("click", function () {
        if (String(state.selected) === String(ch)) return;
        var f = readFilters();
        if (!f.ok) { showFilterError(f.error); return; }
        if (f.from && f.to && f.from > f.to) {
          showFilterError("วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด");
          return;
        }
        state.selected = ch;
        renderOverview(); // update active state
        showFilterError("");
        updateRangeLabel(f);
        setLoading(true);
        loadAccounts(ch, f).finally(function () { setLoading(false); });
      });
      wrap.appendChild(card);
    });
  }

  function loadAccounts(channel, f) {
    var seq = ++state.accountsSeq;
    return rpc("stats_accounts", {
      p_token: state.token,
      p_channel: Number(channel),
      p_from: f.from,
      p_to: f.to
    }).then(function (data) {
      if (seq !== state.accountsSeq) return;
      if (!data || data.ok !== true) {
        if (data && data.error === "unauthorized") { logout("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่"); return; }
        throw new Error((data && data.error) || "accounts_failed");
      }
      renderAccounts(Number(channel), Array.isArray(data.accounts) ? data.accounts : []);
    }).catch(function (e) {
      if (seq !== state.accountsSeq) return;
      toast(errorText(e), "err");
    });
  }

  function renderAccounts(channel, accounts) {
    show($("accountsSection"));
    var nm = channelTitle(channel);
    $("accountsTitle").textContent = "รายชื่อพอร์ต — " + nm + (nm !== ("Channel " + channel) ? " (Channel " + channel + ")" : "");
    $("accountsBadge").textContent = nm === ("Channel " + channel) ? ("Channel " + channel) : (nm + " · Channel " + channel);

    var totalLots = 0, totalDeals = 0;
    accounts.forEach(function (a) {
      totalLots += Number(a.total_lots || 0);
      totalDeals += Number(a.deals || 0);
    });
    $("accountsSubtitle").textContent =
      fmtInt(accounts.length) + " พอร์ต · Lot รวม " + fmtLot(totalLots) + " · ไม้รวม " + fmtInt(totalDeals);

    var body = $("accountsBody");
    body.innerHTML = "";
    var wrap = $("accountsSection").querySelector(".table-wrap");
    var empty = $("accountsEmpty");

    if (!accounts.length) {
      if (wrap) hide(wrap);
      show(empty);
      return;
    }
    if (wrap) show(wrap);
    hide(empty);

    accounts.forEach(function (a, i) {
      var tr = el("tr");

      var tdRank = el("td", "num");
      tdRank.appendChild(el("span", "rank-badge" + (i < 3 ? " top" : ""), i + 1));
      tr.appendChild(tdRank);

      var tdLogin = el("td");
      tdLogin.appendChild(el("span", "acc-login", String(a.login)));
      if (a.server) tdLogin.appendChild(el("span", "acc-server", String(a.server)));
      tr.appendChild(tdLogin);

      tr.appendChild(el("td", "num lot-cell", fmtLot(a.total_lots)));
      tr.appendChild(el("td", "num deal-cell", fmtInt(a.deals)));
      body.appendChild(tr);
    });
  }

  // ---------- change password ----------
  function openPwModal() {
    $("pwOld").value = "";
    $("pwNew").value = "";
    $("pwConfirm").value = "";
    hide($("pwError"));
    show($("pwModal"));
    setTimeout(function () { $("pwOld").focus(); }, 30);
  }
  function closePwModal() { hide($("pwModal")); }

  function submitChangePassword(ev) {
    ev.preventDefault();
    var oldPw = $("pwOld").value;
    var newPw = $("pwNew").value;
    var confirmPw = $("pwConfirm").value;
    var errBox = $("pwError");
    hide(errBox);

    if (newPw.length < 4) {
      errBox.textContent = "รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร";
      show(errBox);
      return;
    }
    if (newPw !== confirmPw) {
      errBox.textContent = "รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน";
      show(errBox);
      return;
    }

    var btn = $("pwSubmit");
    btn.disabled = true;
    rpc("stats_change_password", {
      p_token: state.token,
      p_old_password: oldPw,
      p_new_password: newPw
    }).then(function (data) {
      if (!data || data.ok !== true) {
        if (data && data.error === "unauthorized") { closePwModal(); logout("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่"); return; }
        throw new Error((data && data.error) || "change_failed");
      }
      closePwModal();
      toast("เปลี่ยนรหัสผ่านเรียบร้อยแล้ว", "ok");
    }).catch(function (e) {
      errBox.textContent = errorText(e);
      show(errBox);
    }).finally(function () {
      btn.disabled = false;
    });
  }

  // ---------- login ----------
  function submitLogin(ev) {
    ev.preventDefault();
    var errBox = $("loginError");
    hide(errBox);
    if (!configured) {
      errBox.textContent = "ยังไม่ได้ตั้งค่า Supabase ในไฟล์ config.js";
      show(errBox);
      return;
    }
    var pw = $("loginPassword").value;
    if (!pw) return;
    var btn = $("loginBtn");
    btn.disabled = true;
    setLoading(true);

    rpc("stats_login", { p_password: pw }).then(function (data) {
      if (!data || data.ok !== true) {
        throw new Error((data && data.error) || "wrong_password");
      }
      saveSession(data.token, data.expires_at);
      showApp();
      return loadDashboard();
    }).catch(function (e) {
      errBox.textContent = errorText(e);
      show(errBox);
    }).finally(function () {
      btn.disabled = false;
      setLoading(false);
    });
  }

  // ---------- init ----------
  function init() {
    var loginForm = $("loginForm");
    if (loginForm) loginForm.addEventListener("submit", submitLogin);

    $("togglePw").addEventListener("click", function () {
      var inp = $("loginPassword");
      var showPw = inp.type === "password";
      inp.type = showPw ? "text" : "password";
      this.textContent = showPw ? "ซ่อน" : "แสดง";
    });

    $("applyBtn").addEventListener("click", function () {
      loadDashboard();
    });
    $("clearBtn").addEventListener("click", function () {
      $("dateFrom").value = "";
      $("dateTo").value = "";
      loadDashboard();
    });
    $("lastWeekBtn").addEventListener("click", function () {
      setLastWeekRange();
      loadDashboard();
    });
    [["dateFrom", "dateFromPicker", "dateFromBtn"], ["dateTo", "dateToPicker", "dateToBtn"]].forEach(function (ids) {
      var txt = $(ids[0]), pk = $(ids[1]), btn = $(ids[2]);
      txt.addEventListener("input", function () {
        maskDateInput(txt);
        showFilterError("");
      });
      txt.addEventListener("click", function () {
        openCalendar(ids[0], ids[1]);
      });
      txt.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") { ev.preventDefault(); loadDashboard(); }
      });
      btn.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        openCalendar(ids[0], ids[1]);
      });
      pk.addEventListener("change", function () {
        if (!pk.value) return;
        txt.value = displayFromIso(pk.value);
        showFilterError("");
      });
    });

    $("logoutBtn").addEventListener("click", function () { logout(""); });
    $("changePwBtn").addEventListener("click", openPwModal);
    $("pwCancel").addEventListener("click", closePwModal);
    $("pwForm").addEventListener("submit", submitChangePassword);
    $("pwModal").addEventListener("click", function (ev) {
      if (ev.target === $("pwModal")) closePwModal();
    });

    if (!configured) {
      var cw = $("configWarning");
      cw.textContent = "ยังไม่ได้ตั้งค่า Supabase URL / publishable key ในไฟล์ config.js";
      show(cw);
      showLogin("");
      $("loginBtn").disabled = true;
      return;
    }

    // Default filter on page load: Monday - Friday of last week
    setLastWeekRange();

    if (restoreSession()) {
      showApp();
      loadDashboard();
    } else {
      showLogin("");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
