/* Chat Widget (estilo ManyChat) — embeddável em qualquer site.
   Uso:
     <script src="https://seu-dominio/api/v1/chat/widget.js"
             data-api-url="https://seu-dominio"
             data-key="ck_..."
             data-title="Atendimento"
             data-primary-color="#2563eb"></script>
   Ou: ChatWidget.init({ apiUrl, key, title, primaryColor })
*/
(function (window, document) {
  "use strict";
  var DEFAULTS = {
    apiUrl: "",
    key: "",
    title: "Atendimento",
    subtitle: "Em que podemos ajudar?",
    primaryColor: "#2563eb",
    position: "bottom-right",
  };
  var config = {};
  var els = {};
  var state = { open: false, sending: false, sessionId: null };

  var CSS = [
    ".cw-wrap{position:fixed;z-index:2147483647;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif}",
    ".cw-wrap.br{bottom:24px;right:24px}.cw-wrap.bl{bottom:24px;left:24px}",
    ".cw-btn{width:60px;height:60px;border-radius:30px;border:none;cursor:pointer;color:#fff;font-size:26px;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(0,0,0,.25)}",
    ".cw-win{display:none;flex-direction:column;width:360px;height:520px;background:#fff;border-radius:16px;box-shadow:0 10px 40px rgba(0,0,0,.30);overflow:hidden;margin-bottom:12px}",
    ".cw-win.open{display:flex}",
    ".cw-head{color:#fff;padding:14px 18px;display:flex;justify-content:space-between;align-items:flex-start}",
    ".cw-title{font-weight:700;font-size:15px}.cw-sub{font-size:12px;opacity:.92;margin-top:2px}",
    ".cw-close{background:transparent;border:none;color:#fff;font-size:20px;cursor:pointer}",
    ".cw-msgs{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px;background:#f3f4f6}",
    ".cw-m{max-width:82%;padding:10px 14px;border-radius:14px;font-size:14px;line-height:1.45;white-space:pre-wrap}",
    ".cw-m.u{align-self:flex-end;color:#fff;border-bottom-right-radius:4px}",
    ".cw-m.b{align-self:flex-start;background:#fff;color:#111827;border:1px solid #e5e7eb;border-bottom-left-radius:4px}",
    ".cw-qr{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}",
    ".cw-q{background:#fff;border:1px solid #d1d5db;border-radius:18px;padding:6px 12px;font-size:13px;cursor:pointer;color:#111827}",
    ".cw-inbar{padding:12px;border-top:1px solid #e5e7eb;display:flex;gap:8px;background:#fff}",
    ".cw-in{flex:1;border:1px solid #d1d5db;border-radius:22px;padding:10px 14px;font-size:14px;outline:none}",
    ".cw-send{width:44px;height:44px;border-radius:22px;border:none;color:#fff;cursor:pointer;font-size:17px}",
    ".cw-send:disabled{opacity:.55;cursor:not-allowed}",
    ".cw-typing{font-style:italic;color:#6b7280;font-size:13px;align-self:flex-start}",
    "@media(max-width:480px){.cw-wrap{left:12px;right:12px}.cw-win{width:100%;height:78vh}}",
  ].join("\n");

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function build() {
    if (document.getElementById("cw-root")) return;
    var style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    var root = document.createElement("div");
    root.id = "cw-root";
    root.className = "cw-wrap " + (config.position === "bottom-left" ? "bl" : "br");
    root.innerHTML =
      '<div class="cw-win" id="cw-win">' +
      '<div class="cw-head" style="background:' + config.primaryColor + '">' +
      "<div><div class=\"cw-title\">" + esc(config.title) + "</div><div class=\"cw-sub\">" + esc(config.subtitle) + "</div></div>" +
      '<button class="cw-close" id="cw-close" aria-label="Fechar">✕</button></div>' +
      '<div class="cw-msgs" id="cw-msgs"></div>' +
      '<div class="cw-inbar"><input class="cw-in" id="cw-in" placeholder="Digite sua mensagem…" />' +
      '<button class="cw-send" id="cw-send" aria-label="Enviar" style="background:' + config.primaryColor + '">▶</button></div>' +
      "</div>" +
      '<button class="cw-btn" id="cw-btn" aria-label="Abrir chat" style="background:' + config.primaryColor + '">💬</button>';
    document.body.appendChild(root);
    els = {
      root: root,
      win: document.getElementById("cw-win"),
      msgs: document.getElementById("cw-msgs"),
      btn: document.getElementById("cw-btn"),
      close: document.getElementById("cw-close"),
      input: document.getElementById("cw-in"),
      send: document.getElementById("cw-send"),
    };
    try {
      state.sessionId = sessionStorage.getItem("cw_session_id");
    } catch (e) {}
    els.btn.addEventListener("click", function () {
      state.open = !state.open;
      els.win.classList.toggle("open", state.open);
      if (state.open) {
        els.input.focus();
        scroll();
        if (!els.msgs.children.length) addBot("Olá! 👋 Como posso ajudar você hoje?");
      }
    });
    els.close.addEventListener("click", function () {
      state.open = false;
      els.win.classList.remove("open");
    });
    els.send.addEventListener("click", sendCurrent);
    els.input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendCurrent();
      }
    });
  }

  function scroll() {
    if (els.msgs) els.msgs.scrollTop = els.msgs.scrollHeight;
  }
  function addUser(text) {
    var d = document.createElement("div");
    d.className = "cw-m u";
    d.style.background = config.primaryColor;
    d.textContent = text;
    els.msgs.appendChild(d);
    scroll();
  }
  function addBot(text, quick) {
    var d = document.createElement("div");
    d.className = "cw-m b";
    d.textContent = text;
    els.msgs.appendChild(d);
    if (quick && quick.length) {
      var qr = document.createElement("div");
      qr.className = "cw-qr";
      quick.forEach(function (label) {
        var b = document.createElement("button");
        b.className = "cw-q";
        b.textContent = label;
        b.addEventListener("click", function () {
          sendText(label);
        });
        qr.appendChild(b);
      });
      els.msgs.appendChild(qr);
    }
    scroll();
  }
  function setTyping(show) {
    var el = document.getElementById("cw-typing");
    if (show && !el) {
      el = document.createElement("div");
      el.id = "cw-typing";
      el.className = "cw-typing";
      el.textContent = "digitando…";
      els.msgs.appendChild(el);
    } else if (!show && el) {
      el.remove();
    }
    scroll();
  }

  function sendText(text) {
    if (!text || state.sending) return;
    state.sending = true;
    els.send.disabled = true;
    addUser(text);
    if (els.input) els.input.value = "";
    setTyping(true);
    var url = config.apiUrl.replace(/\/$/, "") + "/api/v1/chat/widget";
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chat-Key": config.key },
      body: JSON.stringify({ message: text, user_id: state.sessionId || undefined }),
    })
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        setTyping(false);
        var d = (data && data.data) || {};
        if (d.session_id) {
          state.sessionId = d.session_id;
          try {
            sessionStorage.setItem("cw_session_id", d.session_id);
          } catch (e) {}
        }
        (d.messages || []).forEach(function (m) {
          addBot(m.text || "", m.quick_replies || (m.buttons || []).map(function (b) { return b.label; }));
          if (m.image_url) {
            var img = document.createElement("img");
            img.src = m.image_url;
            img.style.cssText = "max-width:220px;border-radius:10px;margin-top:6px";
            els.msgs.appendChild(img);
          }
        });
        if (d.lead_captured) addBot("Obrigado! Seus dados foram registrados. Um consultor entrará em contato em breve.");
      })
      .catch(function () {
        setTyping(false);
        addBot("Desculpe, tive um problema de conexão. Tente novamente em instantes.");
      })
      .finally(function () {
        state.sending = false;
        els.send.disabled = false;
      });
  }
  function sendCurrent() {
    var v = els.input.value.trim();
    if (v) sendText(v);
  }

  function init(userConfig) {
    config = Object.assign({}, DEFAULTS, userConfig || {});
    build();
    window.ChatWidget = {
      send: sendText,
      open: function () {
        state.open = true;
        els.win.classList.add("open");
      },
      close: function () {
        state.open = false;
        els.win.classList.remove("open");
      },
      destroy: function () {
        if (els.root) els.root.remove();
      },
    };
  }

  function autoInit() {
    var s = document.currentScript;
    if (!s) return;
    init({
      apiUrl: s.getAttribute("data-api-url") || window.location.origin,
      key: s.getAttribute("data-key") || "",
      title: s.getAttribute("data-title") || DEFAULTS.title,
      subtitle: s.getAttribute("data-subtitle") || DEFAULTS.subtitle,
      primaryColor: s.getAttribute("data-primary-color") || DEFAULTS.primaryColor,
      position: s.getAttribute("data-position") || DEFAULTS.position,
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", autoInit);
  else autoInit();
})(window, document);
