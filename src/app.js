(() => {
  "use strict";

  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;

  const state = {
    settings: {
      ollama_url: "http://127.0.0.1:11434",
      default_model: "",
      system_prompt: "",
      temperature: 0.7,
      top_p: 0.9,
      num_ctx: 4096,
      auto_start_ollama: true,
      idle_unload_minutes: 3,
      unload_on_exit: true,
    },
    models: [],
    loadedModels: [],
    preloadingModel: null,
    preloadAttemptedFor: "",
    selectedModel: "",
    conversations: [],
    currentConv: null,
    online: false,
    searchQuery: "",
    streaming: null, // { requestId, conversationId, messageIndex, rafPending, autoTitleUserMsg }
    autoScroll: true,
    toastTimer: null,
  };

  const el = {
    endpointHost: document.getElementById("endpoint-host"),
    endpointPort: document.getElementById("endpoint-port"),
    endpointSettingsBtn: document.getElementById("endpoint-settings-btn"),
    statusDot: document.getElementById("status-dot"),
    modelTrigger: document.getElementById("model-trigger"),
    modelLabel: document.getElementById("model-label"),
    subPhrase: document.getElementById("sub-phrase"),
    modelPopover: document.getElementById("model-popover"),
    modelList: document.getElementById("model-list"),
    ramStatus: document.getElementById("ram-status"),
    unloadBtn: document.getElementById("unload-btn"),
    refreshModelsBtn: document.getElementById("refresh-models-btn"),
    historyBtn: document.getElementById("history-btn"),
    newChatBtn: document.getElementById("new-chat-btn"),
    settingsBtn: document.getElementById("settings-btn"),
    offlineBanner: document.getElementById("offline-banner"),
    offlineMessage: document.getElementById("offline-message"),
    retryBtn: document.getElementById("retry-btn"),
    viewport: document.getElementById("messages-viewport"),
    messagesContainer: document.getElementById("messages-container"),
    emptyState: document.getElementById("empty-state"),
    emptyStatus: document.getElementById("empty-status"),
    wilooHero: document.getElementById("wiloo-hero"),
    wilooMini: document.getElementById("wiloo-mini"),
    composerForm: document.getElementById("composer-form"),
    composerPill: document.getElementById("composer-pill"),
    promptInput: document.getElementById("prompt-input"),
    sendBtn: document.getElementById("send-btn"),
    historyBackdrop: document.getElementById("history-backdrop"),
    historyDrawer: document.getElementById("history-drawer"),
    closeHistoryBtn: document.getElementById("close-history-btn"),
    drawerNewChatBtn: document.getElementById("drawer-new-chat-btn"),
    searchInput: document.getElementById("search-input"),
    convList: document.getElementById("conversation-list"),
    settingsModal: document.getElementById("settings-modal"),
    closeSettingsBtn: document.getElementById("close-settings-btn"),
    cancelSettingsBtn: document.getElementById("cancel-settings-btn"),
    saveSettingsBtn: document.getElementById("save-settings-btn"),
    settingUrl: document.getElementById("setting-url"),
    testUrlBtn: document.getElementById("test-url-btn"),
    testUrlResult: document.getElementById("test-url-result"),
    settingSystem: document.getElementById("setting-system"),
    settingTemp: document.getElementById("setting-temp"),
    tempValue: document.getElementById("temp-value"),
    settingTopP: document.getElementById("setting-top-p"),
    topPValue: document.getElementById("top-p-value"),
    settingCtx: document.getElementById("setting-ctx"),
    settingIdle: document.getElementById("setting-idle"),
    settingAutoStart: document.getElementById("setting-autostart"),
    settingUnloadExit: document.getElementById("setting-unload-exit"),
    toast: document.getElementById("toast"),
  };

  // Icône Tabler "ti-copy" en SVG inline (100 % hors ligne)
  const COPY_ICON = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>`;

  function uuid() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return "id-" + Date.now() + "-" + Math.random().toString(16).slice(2);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatSize(bytes) {
    if (!bytes) return "";
    const gb = bytes / (1024 * 1024 * 1024);
    if (gb >= 1) return `${gb.toFixed(1).replace(".", ",")} Go`;
    return `${(bytes / (1024 * 1024)).toFixed(0)} Mo`;
  }

  function parseEndpoint(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const host = u.hostname === "localhost" ? "127.0.0.1" : u.hostname;
      const port = u.port ? `:${u.port}` : u.protocol === "https:" ? ":443" : "";
      return { host, port };
    } catch {
      return { host: rawUrl.replace(/^https?:\/\//, ""), port: "" };
    }
  }

  function updateEndpointDisplay() {
    const { host, port } = parseEndpoint(state.settings.ollama_url || "http://127.0.0.1:11434");
    el.endpointHost.textContent = host;
    el.endpointPort.textContent = port;
  }

  function deriveTitle(text) {
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) return "Nouveau chat";
    return clean.length > 48 ? clean.slice(0, 48).trim() + "…" : clean;
  }

  function showToast(msg, isError = false) {
    clearTimeout(state.toastTimer);
    el.toast.textContent = msg;
    el.toast.classList.toggle("error", isError);
    el.toast.classList.remove("hidden");
    state.toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2500);
  }

  async function copyText(text, label = "Copié") {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(label);
    }
  }

  // Rendu Markdown sécurisé (GFM : titres h1-h6, gras/italique imbriqués, listes imbriquées/lâches/tâches,
  // citations récursives, tableaux alignés, blocs de code ``` et ~~~, échappements, liens et autoliens)
  function renderInline(raw) {
    if (!raw) return "";
    const tokens = [];
    const stash = (html) => {
      const idx = tokens.push(html) - 1;
      return `\u0000T${idx}\u0000`;
    };

    // 1. Protéger les extraits de code inline (1 ou plusieurs backticks : `a` ou ``a `b` ``)
    let s = "";
    let pos = 0;
    while (pos < raw.length) {
      if (raw[pos] === "\\") {
        const next = raw[pos + 1];
        if (next && /[\\`*_{}[\]()#+\-.!~|>]/ .test(next)) {
          s += stash(escapeHtml(next));
          pos += 2;
          continue;
        }
        s += raw[pos++];
        continue;
      }
      if (raw[pos] === "`") {
        let tickLen = 0;
        while (raw[pos + tickLen] === "`") tickLen++;
        const closeDelim = "`".repeat(tickLen);
        let search = pos + tickLen;
        let found = -1;
        while (search < raw.length) {
          const idx = raw.indexOf(closeDelim, search);
          if (idx === -1) break;
          // Vérifier longueur exacte de la séquence de backticks fermante
          let endLen = 0;
          while (raw[idx + endLen] === "`") endLen++;
          if (endLen === tickLen) {
            found = idx;
            break;
          }
          search = idx + endLen;
        }
        if (found !== -1) {
          let code = raw.slice(pos + tickLen, found);
          if (code.length >= 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim().length > 0) {
            code = code.slice(1, -1);
          }
          s += stash(`<code class="inline-code">${escapeHtml(code)}</code>`);
          pos = found + tickLen;
          continue;
        }
        // Pas de fermeture : garder les backticks littéraux
        s += closeDelim;
        pos += tickLen;
        continue;
      }
      s += raw[pos++];
    }

    // 2. Autoliens <https://...> et <http://...> avant échappement HTML
    s = s.replace(/<(https?:\/\/[^\s<>]+)>/g, (_, url) => {
      const safeUrl = escapeHtml(url);
      return stash(`<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a>`);
    });

    // 3. Échapper le HTML restant (protection XSS)
    s = escapeHtml(s);

    // 4. Liens Markdown [texte](https://...) avec parenthèses équilibrées
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/(?:[^\s()]+|\([^\s()]*\))+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, label, url) => {
      const inner = renderInlineFormatted(label);
      return stash(`<a href="${url}" target="_blank" rel="noopener noreferrer">${inner}</a>`);
    });

    // 5. Formatage inline (barré, gras, italique, imbrications)
    s = renderInlineFormatted(s);

    // 6. Restaurer les jetons protégés (en boucle si imbriqués dans un lien)
    for (let pass = 0; pass < 3 && s.includes("\u0000T"); pass++) {
      s = s.replace(/\u0000T(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? "");
    }
    return s;
  }

  function renderInlineFormatted(input) {
    let s = input;
    // Barré ~~texte~~
    s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>");
    // Gras + italique ***texte*** ou ___texte___
    s = s.replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, "<strong><em>$1</em></strong>");
    s = s.replace(/(^|[^\p{L}\p{N}_])___(?=\S)([\s\S]*?\S)___(?=$|[^\p{L}\p{N}_])/gu, "$1<strong><em>$2</em></strong>");
    // Gras **texte** (autorise *italique* à l'intérieur)
    s = s.replace(/\*\*(?=\S)((?:(?!\*\*).)+?)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^\p{L}\p{N}_])__(?=\S)((?:(?!__).)+?)__(?=$|[^\p{L}\p{N}_])/gu, "$1<strong>$2</strong>");
    // Italique *texte* et _texte_ (ne touche pas foo_bar_baz)
    s = s.replace(/(^|[^*])\*([^*\s](?:[^*]*?[^*\s])?)\*(?!\*)/g, "$1<em>$2</em>");
    s = s.replace(/(^|[^\p{L}\p{N}_])_([^_\s](?:[^_]*?[^_\s])?)_(?=$|[^\p{L}\p{N}_])/gu, "$1<em>$2</em>");
    return s;
  }

  // Coloration syntaxique légère en une passe (100 % hors ligne, échappée HTML)
  const LANG_KEYWORDS = {
    rust: new Set(["as","async","await","break","const","continue","crate","dyn","else","enum","extern","false","fn","for","if","impl","in","let","loop","match","mod","move","mut","pub","ref","return","self","Self","static","struct","super","trait","true","type","unsafe","use","where","while","Some","None","Ok","Err"]),
    js: new Set(["async","await","break","case","catch","class","const","continue","default","delete","do","else","export","extends","false","finally","for","from","function","if","import","in","instanceof","let","new","null","of","return","static","super","switch","this","throw","true","try","typeof","undefined","var","void","while","yield","interface","type","as","readonly","enum"]),
    python: new Set(["and","as","assert","async","await","break","class","continue","def","del","elif","else","except","False","finally","for","from","global","if","import","in","is","lambda","None","nonlocal","not","or","pass","raise","return","True","try","while","with","yield"]),
    shell: new Set(["if","then","else","elif","fi","for","while","do","done","case","esac","function","return","export","local","in","echo","cd","ls","exit","true","false","param","foreach","try","catch","finally","throw","switch","break","continue","Set-Location","Get-ChildItem","Get-Content","Set-Content","New-Item","Remove-Item","Write-Output","Write-Host","Select-Object","Where-Object","ForEach-Object","Format-Table","Format-List","Test-Path","Copy-Item","Move-Item","Start-Process","Stop-Process","Get-Process"]),
    sql: new Set(["SELECT","FROM","WHERE","JOIN","LEFT","RIGHT","INNER","OUTER","ON","GROUP","BY","ORDER","HAVING","INSERT","INTO","VALUES","UPDATE","SET","DELETE","CREATE","TABLE","ALTER","DROP","INDEX","AS","AND","OR","NOT","NULL","IS","IN","LIKE","LIMIT","OFFSET","DISTINCT","UNION","CASE","WHEN","THEN","ELSE","END","PRIMARY","KEY","FOREIGN","REFERENCES","DEFAULT","COUNT","SUM","AVG","MIN","MAX"]),
    clike: new Set(["auto","bool","break","case","catch","char","class","const","continue","default","delete","do","double","else","enum","extern","false","float","for","func","function","go","goto","if","import","in","int","interface","long","map","namespace","new","nil","null","nullptr","override","package","private","protected","public","return","short","signed","sizeof","static","struct","switch","template","this","throw","true","try","typedef","typename","unsigned","using","var","virtual","void","while"]),
    generic: new Set(["if","else","elif","for","while","do","switch","case","break","continue","return","function","fn","def","class","struct","enum","impl","trait","let","const","var","import","export","from","use","async","await","try","catch","finally","throw","true","false","null","None","True","False","and","or","not","in","new","this","self"])
  };

  function normalizeLang(lang) {
    const l = (lang || "").trim().toLowerCase();
    if (!l || ["text", "texte", "txt", "plain", "plaintext", "md", "markdown"].includes(l)) return "plain";
    if (["rs", "rust"].includes(l)) return "rust";
    if (["js", "javascript", "mjs", "cjs", "ts", "typescript", "jsx", "tsx"].includes(l)) return "js";
    if (["py", "python", "python3"].includes(l)) return "python";
    if (["sh", "bash", "zsh", "shell", "console", "ps1", "pwsh", "powershell", "cmd", "bat"].includes(l)) return "shell";
    if (l === "json" || l === "jsonc") return "json";
    if (["html", "htm", "xml", "svg"].includes(l)) return "markup";
    if (["css", "scss", "sass", "less"].includes(l)) return "css";
    if (l === "sql") return "sql";
    if (["yaml", "yml", "toml", "ini", "env", "conf"].includes(l)) return "config";
    if (["c", "h", "cpp", "cc", "cxx", "hpp", "cs", "csharp", "java", "go", "kotlin", "swift", "php"].includes(l)) return "clike";
    return "generic";
  }

  function wrapTok(cls, text) {
    return `<span class="${cls}">${escapeHtml(text)}</span>`;
  }

  function highlightMarkup(code) {
    const re = /<!--[\s\S]*?(?:-->|$)|<![A-Za-z][^>]*>|<\/?[A-Za-z][A-Za-z0-9:_-]*|\/?>|\s+|[A-Za-z_:][A-Za-z0-9:._-]*(?=\s*=)|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)/g;
    let out = "";
    let last = 0;
    let m;
    while ((m = re.exec(code)) !== null) {
      if (m.index > last) out += escapeHtml(code.slice(last, m.index));
      const tok = m[0];
      if (tok.startsWith("<!--")) out += wrapTok("tok-com", tok);
      else if (tok.startsWith("<!")) out += wrapTok("tok-type", tok);
      else if (tok.startsWith("<")) out += wrapTok("tok-tag", tok);
      else if (tok === ">" || tok === "/>") out += wrapTok("tok-tag", tok);
      else if (tok.startsWith('"') || tok.startsWith("'")) out += wrapTok("tok-str", tok);
      else if (/^\s+$/.test(tok)) out += tok;
      else out += wrapTok("tok-prop", tok);
      last = re.lastIndex;
    }
    if (last < code.length) out += escapeHtml(code.slice(last));
    return out;
  }

  function highlightCode(rawCode, rawLang) {
    const code = rawCode.replace(/\n$/, "");
    const lang = normalizeLang(rawLang);
    if (lang === "plain") return escapeHtml(code);
    if (lang === "markup") return highlightMarkup(code);

    const kwSet = LANG_KEYWORDS[lang] || LANG_KEYWORDS.generic;
    const isSql = lang === "sql";
    const isJson = lang === "json";
    const isConfig = lang === "config";
    const isCss = lang === "css";
    const isShell = lang === "shell";
    const isPython = lang === "python";
    const isRust = lang === "rust";

    // Tokeniseur en une passe ordonné : commentaires, chaînes, clés/variables, nombres, identifiants
    let pattern;
    if (isJson) {
      pattern = /\/\/[^\n]*|"(?:\\.|[^"\\])*(?:"|$)|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b(?:true|false|null)\b/g;
    } else if (isConfig) {
      pattern = /#[^\n]*|;[^\n]*|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|^\s*\[[^\]]+\]|^\s*[A-Za-z0-9_.-]+(?=\s*[:=])|\b(?:true|false|yes|no|null)\b|-?\b\d+(?:\.\d+)?\b/gm;
    } else if (isCss) {
      pattern = /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|@[A-Za-z-]+|#[0-9a-fA-F]{3,8}\b|[a-z-]+(?=\s*:)|-?\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|s|ms|deg|fr)?\b|\.[A-Za-z_-][A-Za-z0-9_-]*/g;
    } else if (isSql) {
      pattern = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*(?:'|$)|"(?:""|[^"])*(?:"|$)|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b/g;
    } else if (isShell) {
      pattern = /#[^\n]*|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|\$[A-Za-z_][A-Za-z0-9_:]*(?:\{[^{}]*\})?|\$\{[^}]*\}|\b\d+(?:\.\d+)?\b|\b[A-Za-z][A-Za-z0-9_-]*\b/g;
    } else if (isPython) {
      pattern = /#[^\n]*|"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|@[A-Za-z_][A-Za-z0-9_.]*|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b/g;
    } else if (isRust) {
      pattern = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])'|\b[A-Za-z_][A-Za-z0-9_]*!|#[!]?\[[^\]]*\]|\b0x[0-9a-fA-F_]+\b|\b\d[\d_]*(?:\.[\d_]+)?(?:u8|u16|u32|u64|usize|i8|i16|i32|i64|isize|f32|f64)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b/g;
    } else {
      pattern = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|#[^\n]*|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|`(?:\\.|[^`\\])*(?:`|$)|\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b/g;
    }

    let out = "";
    let last = 0;
    let m;
    while ((m = pattern.exec(code)) !== null) {
      if (m.index > last) out += escapeHtml(code.slice(last, m.index));
      const tok = m[0];
      const after = code.slice(pattern.lastIndex);

      if (
        tok.startsWith("//") ||
        tok.startsWith("/*") ||
        (isSql && tok.startsWith("--")) ||
        ((isPython || isShell || isConfig) && tok.startsWith("#")) ||
        (isConfig && tok.startsWith(";"))
      ) {
        out += wrapTok("tok-com", tok);
      } else if (isRust && (tok.startsWith("#[") || tok.startsWith("#!["))) {
        out += wrapTok("tok-prop", tok);
      } else if (isJson && tok.startsWith('"')) {
        out += /^\s*:/.test(after) ? wrapTok("tok-prop", tok) : wrapTok("tok-str", tok);
      } else if (isConfig && /^\s*\[[^\]]+\]$/.test(tok)) {
        out += wrapTok("tok-kw", tok);
      } else if (isConfig && /^\s*[A-Za-z0-9_.-]+$/.test(tok) && /^\s*[:=]/.test(after)) {
        out += wrapTok("tok-prop", tok);
      } else if (isCss && (tok.startsWith("@") || tok.startsWith("."))) {
        out += wrapTok("tok-kw", tok);
      } else if (isCss && /^[a-z-]+$/.test(tok) && /^\s*:/.test(after)) {
        out += wrapTok("tok-prop", tok);
      } else if (isCss && tok.startsWith("#")) {
        out += wrapTok("tok-num", tok);
      } else if (
        tok.startsWith('"') ||
        tok.startsWith("'") ||
        tok.startsWith("`")
      ) {
        out += wrapTok("tok-str", tok);
      } else if (isShell && tok.startsWith("$")) {
        out += wrapTok("tok-prop", tok);
      } else if (isPython && tok.startsWith("@")) {
        out += wrapTok("tok-prop", tok);
      } else if (isRust && tok.endsWith("!")) {
        out += wrapTok("tok-fn", tok);
      } else if (/^-?\d/.test(tok)) {
        out += wrapTok("tok-num", tok);
      } else if (isJson && (tok === "true" || tok === "false" || tok === "null")) {
        out += wrapTok("tok-kw", tok);
      } else if (isSql && kwSet.has(tok.toUpperCase())) {
        out += wrapTok("tok-kw", tok);
      } else if (kwSet.has(tok)) {
        out += wrapTok("tok-kw", tok);
      } else if (/^\s*\(/.test(after)) {
        out += wrapTok("tok-fn", tok);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(tok) && !isSql) {
        out += wrapTok("tok-type", tok);
      } else if (tok.startsWith("#") && !isCss) {
        out += wrapTok("tok-com", tok);
      } else {
        out += escapeHtml(tok);
      }

      last = pattern.lastIndex;
    }

    if (last < code.length) out += escapeHtml(code.slice(last));
    return out;
  }

  function renderCodeBlockHtml(lang, code) {
    const cleanLang = (lang || "texte").trim() || "texte";
    const highlighted = highlightCode(code, cleanLang);
    return `<div class="code-block"><div class="code-header"><span>${escapeHtml(cleanLang)}</span><button type="button" class="copy-code-btn">Copier</button></div><pre><code>${highlighted}</code></pre></div>`;
  }

  function parseFenceOpen(line) {
    const m = line.match(/^\s*(`{3,}|~{3,})([^\n]*)$/);
    if (!m) return null;
    const marker = m[1];
    const info = m[2].trim();
    // Une ligne comme ```code``` sur une seule ligne n'est pas un bloc clôturé
    if (marker[0] === "`" && info.includes("`")) return null;
    const lang = info.split(/\s+/)[0] || "";
    const indent = (line.match(/^\s*/) || [""])[0].length;
    return { char: marker[0], len: marker.length, lang, indent };
  }

  function isFenceClose(line, fence) {
    const re = new RegExp(`^\\s*${fence.char === "~" ? "~" : "`"}{${fence.len},}\\s*$`);
    return re.test(line);
  }

  function isTableDelimiter(line) {
    const trimmed = line.trim();
    if (!trimmed.includes("-") || !trimmed.includes("|")) return false;
    return /^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(trimmed) ||
      /^\|\s*:?-+:?\s*\|$/.test(trimmed);
  }

  function splitTableRow(line) {
    let s = line.trim();
    if (s.startsWith("|")) s = s.slice(1);
    if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
    const cells = [];
    let cur = "";
    for (let k = 0; k < s.length; k++) {
      if (s[k] === "\\" && s[k + 1] === "|") {
        cur += "|";
        k++;
      } else if (s[k] === "|") {
        cells.push(cur.trim());
        cur = "";
      } else {
        cur += s[k];
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseTableAlign(delimLine) {
    return splitTableRow(delimLine).map((cell) => {
      const left = cell.startsWith(":");
      const right = cell.endsWith(":");
      if (left && right) return "center";
      if (right) return "right";
      if (left) return "left";
      return "";
    });
  }

  function parseHeading(line) {
    const m = line.match(/^\s{0,3}(#{1,6})(?:\s+(.*))?$/);
    if (!m) return null;
    let text = (m[2] || "").trim();
    // Supprimer les # de fermeture optionnels ("## Titre ##")
    text = text.replace(/\s+#+\s*$/, "").trim();
    if (!text) return null;
    return { level: m[1].length, text };
  }

  function isHrLine(line) {
    const t = line.trim();
    return /^(?:-\s*){3,}$|^(?:\*\s*){3,}$|^(?:_\s*){3,}$/.test(t);
  }

  function parseListMarker(line) {
    const m = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (!m) return null;
    const indent = m[1].replace(/\t/g, "    ").length;
    const marker = m[2];
    const ordered = /^\d/.test(marker);
    return {
      indent,
      ordered,
      start: ordered ? parseInt(marker, 10) : 1,
      content: m[3],
    };
  }

  function renderTaskOrInline(text) {
    const task = text.match(/^\[([ xX])\]\s+(.*)$/);
    if (task) {
      const checked = task[1].toLowerCase() === "x";
      return {
        isTask: true,
        html: `<span class="task-box${checked ? " checked" : ""}" aria-hidden="true">${checked ? "✓" : ""}</span><span>${renderInline(task[2])}</span>`,
      };
    }
    return { isTask: false, html: renderInline(text) };
  }

  function parseList(lines, startIdx) {
    const first = parseListMarker(lines[startIdx]);
    const baseIndent = first.indent;
    const tag = first.ordered ? "ol" : "ul";
    const startAttr = first.ordered && first.start !== 1 ? ` start="${first.start}"` : "";

    const items = [];
    let i = startIdx;

    while (i < lines.length) {
      const cur = parseListMarker(lines[i]);
      if (!cur || cur.indent !== baseIndent || cur.ordered !== first.ordered) {
        break;
      }

      const itemLines = [cur.content];
      i++;

      // Collecter les lignes de continuation, sous-listes, blocs de code indentés et lignes vides entre items
      while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
          // Regarder plus loin si un autre item de même liste suit après la ligne vide
          let j = i;
          while (j < lines.length && !lines[j].trim()) j++;
          if (j >= lines.length) {
            i = j;
            break;
          }
          const nextMarker = parseListMarker(lines[j]);
          if (nextMarker && nextMarker.indent === baseIndent && nextMarker.ordered === first.ordered) {
            i = j;
            break;
          }
          if (nextMarker && nextMarker.indent > baseIndent) {
            itemLines.push("");
            i = j;
            continue;
          }
          const nextIndent = (lines[j].match(/^\s*/) || [""])[0].replace(/\t/g, "    ").length;
          if (nextIndent > baseIndent && !parseHeading(lines[j]) && !isHrLine(lines[j])) {
            itemLines.push("");
            i = j;
            continue;
          }
          // Fin de la liste
          i = j;
          break;
        }

        const nextMarker = parseListMarker(line);
        if (nextMarker && nextMarker.indent === baseIndent && nextMarker.ordered === first.ordered) {
          break;
        }
        if (nextMarker && nextMarker.indent === baseIndent && nextMarker.ordered !== first.ordered) {
          break;
        }
        if (nextMarker && nextMarker.indent < baseIndent) {
          break;
        }
        if (nextMarker && nextMarker.indent > baseIndent) {
          itemLines.push(line.slice(Math.min(baseIndent + 2, (line.match(/^\s*/) || [""])[0].length)));
          i++;
          continue;
        }

        const fence = parseFenceOpen(line);
        if (fence) {
          if (fence.indent > baseIndent) {
            const stripLen = Math.min(fence.indent, baseIndent + 2);
            itemLines.push(line.slice(stripLen));
            i++;
            while (i < lines.length) {
              const fl = lines[i];
              itemLines.push(fl.length >= stripLen ? fl.slice(stripLen) : fl);
              i++;
              if (isFenceClose(fl, fence)) break;
            }
            continue;
          }
          break;
        }

        if (parseHeading(line) || isHrLine(line) || /^\s{0,3}>\s?/.test(line)) {
          break;
        }

        const lineIndent = (line.match(/^\s*/) || [""])[0].replace(/\t/g, "    ").length;
        if (lineIndent > baseIndent) {
          itemLines.push(line.trim());
          i++;
          continue;
        }
        // Ligne non indentée collée juste sous un item : continuation tant que ce n'est pas un autre bloc
        itemLines.push(trimmed);
        i++;
      }

      // Rendre le contenu de l'item (récursif si sous-liste / bloc de code / paragraphes multiples)
      const hasNestedBlock = itemLines.some(
        (l, idx) => idx > 0 && (parseListMarker(l) || parseFenceOpen(l) || l.trim() === "")
      );
      if (hasNestedBlock) {
        const firstLine = itemLines[0];
        const taskInfo = renderTaskOrInline(firstLine);
        const restHtml = renderMarkdownBlocks(itemLines.slice(1));
        items.push(`<li${taskInfo.isTask ? ' class="task-item"' : ""}>${taskInfo.html}${restHtml}</li>`);
      } else {
        const taskInfo = renderTaskOrInline(itemLines[0]);
        const rest = itemLines.slice(1).map((l) => `<br />${renderInline(l)}`).join("");
        items.push(`<li${taskInfo.isTask ? ' class="task-item"' : ""}>${taskInfo.html}${rest}</li>`);
      }

      // S'arrêter si la prochaine ligne n'est pas un item compatible
      if (i < lines.length) {
        const peek = parseListMarker(lines[i]);
        if (!peek || peek.indent !== baseIndent || peek.ordered !== first.ordered) {
          break;
        }
      }
    }

    return { html: `<${tag}${startAttr}>${items.join("")}</${tag}>`, nextIndex: i };
  }

  function renderMarkdownBlocks(lines) {
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // Bloc de code clôturé (``` ou ~~~, 3+ caractères)
      const fence = parseFenceOpen(line);
      if (fence) {
        const codeLines = [];
        i++;
        while (i < lines.length) {
          const curLine = lines[i];
          if (isFenceClose(curLine, fence)) {
            i++;
            break;
          }
          // Fermeture collée à du texte (ex. "```fin")
          if (fence.char === "`") {
            const closeRe = new RegExp(`^\\s*\`{${fence.len},}([^\`\\s].*)$`);
            const closeMatch = curLine.match(closeRe);
            if (closeMatch) {
              lines.splice(i, 1, closeMatch[1]);
              break;
            }
          }
          const strip = fence.indent > 0 && curLine.startsWith(" ".repeat(fence.indent)) ? fence.indent : 0;
          codeLines.push(curLine.slice(strip));
          i++;
        }
        out.push(renderCodeBlockHtml(fence.lang, codeLines.join("\n")));
        continue;
      }

      // Titres h1..h6
      const heading = parseHeading(line);
      if (heading) {
        out.push(`<h${heading.level}>${renderInline(heading.text)}</h${heading.level}>`);
        i++;
        continue;
      }

      // Règle horizontale
      if (isHrLine(line)) {
        out.push("<hr />");
        i++;
        continue;
      }

      // Citation (récursive : gère listes, titres, code, paragraphes à l'intérieur)
      if (/^\s{0,3}>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
          i++;
        }
        out.push(`<blockquote>${renderMarkdownBlocks(quoteLines)}</blockquote>`);
        continue;
      }

      // Tableau GFM avec alignements et \| échappé
      if (
        trimmed.includes("|") &&
        i + 1 < lines.length &&
        isTableDelimiter(lines[i + 1])
      ) {
        const headers = splitTableRow(line);
        const aligns = parseTableAlign(lines[i + 1]);
        i += 2;
        const rows = [];
        while (
          i < lines.length &&
          lines[i].trim() !== "" &&
          lines[i].includes("|") &&
          !parseFenceOpen(lines[i]) &&
          !parseHeading(lines[i])
        ) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        const ths = headers
          .map((h, idx) => {
            const al = aligns[idx] ? ` style="text-align:${aligns[idx]}"` : "";
            return `<th${al}>${renderInline(h)}</th>`;
          })
          .join("");
        const trs = rows
          .map((r) => {
            const tds = headers
              .map((_, idx) => {
                const al = aligns[idx] ? ` style="text-align:${aligns[idx]}"` : "";
                return `<td${al}>${renderInline(r[idx] ?? "")}</td>`;
              })
              .join("");
            return `<tr>${tds}</tr>`;
          })
          .join("");
        out.push(`<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
        continue;
      }

      // Liste (ordonnée, non ordonnée, imbriquée, lâche, tâches)
      if (parseListMarker(line)) {
        const parsed = parseList(lines, i);
        out.push(parsed.html);
        i = parsed.nextIndex;
        continue;
      }

      // Paragraphe (s'arrête proprement avant tout autre bloc Markdown)
      const para = [];
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        if (!curTrim) break;
        if (i > 0 && para.length > 0) {
          if (
            parseFenceOpen(cur) ||
            parseHeading(cur) ||
            isHrLine(cur) ||
            /^\s{0,3}>\s?/.test(cur) ||
            parseListMarker(cur) ||
            (curTrim.includes("|") && i + 1 < lines.length && isTableDelimiter(lines[i + 1]))
          ) {
            break;
          }
        }
        // Si une ouverture ``` apparaît collée en milieu de ligne (ex: "texte```js"), couper proprement
        const inlineFencePos = cur.indexOf("```");
        if (inlineFencePos > 0) {
          const before = cur.slice(0, inlineFencePos).trim();
          const rest = cur.slice(inlineFencePos);
          if (before) para.push(renderInline(before));
          lines.splice(i, 1, rest);
          break;
        }
        para.push(renderInline(cur));
        i++;
      }
      if (para.length) {
        out.push(`<p>${para.join("<br />")}</p>`);
      }
    }

    return out.join("");
  }

  function renderMarkdown(text) {
    if (!text) return "";
    const normalized = String(text).replace(/\r\n?/g, "\n");
    return renderMarkdownBlocks(normalized.split("\n"));
  }

  // Santé & modèles Ollama
  async function checkAndLoadModels(tryAutoStart = false) {
    updateEndpointDisplay();
    el.statusDot.className = "status-dot";
    el.modelLabel.textContent = tryAutoStart ? "Démarrage…" : "Connexion…";
    el.subPhrase.textContent = "";

    try {
      const health = tryAutoStart
        ? await invoke("ensure_ollama_started")
        : await invoke("check_ollama", { baseUrl: null });
      state.online = health.online;
      if (health.online) {
        el.offlineBanner.classList.add("hidden");
        const models = await invoke("list_models", { baseUrl: null });
        state.models = models;
        selectPreferredModel();
        await refreshLoadedModels();
        renderModelList();
      } else {
        state.loadedModels = [];
        state.preloadingModel = null;
        el.offlineMessage.textContent = health.error || "Ollama est inaccessible.";
        el.offlineBanner.classList.remove("hidden");
        state.models = [];
        state.selectedModel = "";
        renderModelList();
      }
    } catch (err) {
      state.online = false;
      state.loadedModels = [];
      state.preloadingModel = null;
      el.offlineMessage.textContent = String(err);
      el.offlineBanner.classList.remove("hidden");
    }
    updateModelSubtitle();
    updateRamStatus();
  }

  async function refreshLoadedModels() {
    if (!state.online) {
      state.loadedModels = [];
      updateRamStatus();
      return;
    }
    try {
      state.loadedModels = await invoke("get_loaded_models");
    } catch {
      state.loadedModels = [];
    }
    updateRamStatus();
    updateModelSubtitle();
  }

  function isSelectedModelLoaded() {
    return (
      !!state.selectedModel &&
      state.loadedModels.some((m) => m.name === state.selectedModel)
    );
  }

  function updateRamStatus() {
    if (!state.online) {
      el.ramStatus.textContent = "hors ligne";
      el.unloadBtn.classList.add("hidden");
      return;
    }
    const totalBytes = state.loadedModels.reduce((acc, m) => acc + (m.size || 0), 0);
    if (state.loadedModels.length === 0) {
      el.ramStatus.textContent = state.preloadingModel ? "chargement en RAM…" : "0 Mo en RAM (veille)";
      el.unloadBtn.classList.add("hidden");
    } else {
      el.ramStatus.textContent = `${formatSize(totalBytes) || state.loadedModels.length + " modèle(s)"} en RAM`;
      el.unloadBtn.classList.remove("hidden");
    }
  }

  function triggerPreloadIfNeeded() {
    if (!state.online || !state.selectedModel || state.streaming) return;
    if (isSelectedModelLoaded() || state.preloadingModel === state.selectedModel) return;
    if (state.preloadAttemptedFor === state.selectedModel) return;

    state.preloadAttemptedFor = state.selectedModel;
    invoke("preload_model", { model: state.selectedModel }).catch(() => {
      state.preloadAttemptedFor = "";
    });
  }

  function selectPreferredModel() {
    if (!state.models.length) {
      state.selectedModel = "";
      return;
    }
    const preferred =
      (state.currentConv && state.currentConv.model) ||
      state.selectedModel ||
      state.settings.default_model ||
      state.models[0].name;
    const found = state.models.some((m) => m.name === preferred);
    state.selectedModel = found ? preferred : state.models[0].name;
  }

  function syncWilooPlacement(hasMessages) {
    const wiloo = window.Wiloo3D && window.Wiloo3D.get();
    if (!wiloo) return;
    if (hasMessages) {
      el.wilooMini.classList.remove("hidden");
      wiloo.mount(el.wilooMini, "mini");
    } else {
      el.wilooMini.classList.add("hidden");
      wiloo.mount(el.wilooHero, "hero");
    }
  }

  function syncWilooMood() {
    const wiloo = window.Wiloo3D && window.Wiloo3D.get();
    if (!wiloo) return;
    wiloo.setOffline(!state.online);
    if (!state.online) {
      wiloo.setMood("sleepy");
    } else if (state.preloadingModel) {
      wiloo.setMood("curious");
    } else if (state.streaming) {
      const msg =
        state.currentConv && state.currentConv.messages[state.streaming.messageIndex];
      wiloo.setMood(msg && msg.content ? "neutral" : "curious");
    } else if (isSelectedModelLoaded()) {
      wiloo.setMood("neutral");
    } else {
      wiloo.setMood("sleepy");
    }
  }

  function reactWilooToText(text) {
    const wiloo = window.Wiloo3D && window.Wiloo3D.get();
    if (!wiloo || !text) return;
    const t = text.toLowerCase();
    if (/\b(merci|bravo|adore|génial|genial|super|top|parfait|t'es le meilleur)\b|[❤️❤😍🥰💕]/.test(t)) {
      wiloo.triggerBurst("love", 2.0);
    } else if (/\b(wink|clin|blague|haha|mdr)\b|[😉😜]/.test(t)) {
      wiloo.triggerBurst("wink", 1.8);
    } else if (/\b(wow|incroyable|oh|waouh|sérieux|serieusement)\b|[😮😲🤯]/.test(t)) {
      wiloo.triggerBurst("surprised", 1.7);
    } else if (t.includes("?")) {
      wiloo.triggerBurst("curious", 1.5);
    }
  }

  function updateModelSubtitle() {
    if (!state.online) {
      el.statusDot.className = "status-dot offline";
      el.modelLabel.textContent = "hors ligne";
      el.subPhrase.textContent = "— clique pour vérifier";
      el.emptyStatus.textContent = "Ollama est hors ligne";
      syncWilooMood();
      return;
    }

    if (!state.selectedModel) {
      el.statusDot.className = "status-dot online";
      el.modelLabel.textContent = "aucun modèle";
      el.subPhrase.textContent = "installé sur ta machine";
      el.emptyStatus.textContent = "Aucun modèle détecté (ex. ollama pull qwen2.5:3b)";
      syncWilooMood();
      return;
    }

    el.modelLabel.textContent = state.selectedModel;
    el.emptyStatus.textContent = `Wiloo est prêt (${state.selectedModel})`;

    if (state.preloadingModel === state.selectedModel || state.streaming) {
      el.statusDot.className = "status-dot loading";
      el.subPhrase.textContent = state.streaming ? "répond…" : "chargement…";
    } else if (isSelectedModelLoaded()) {
      el.statusDot.className = "status-dot loaded";
      el.subPhrase.textContent = "tourne sur ta machine";
    } else {
      el.statusDot.className = "status-dot online";
      el.subPhrase.textContent = "en veille · 0 RAM";
    }
    syncWilooMood();
  }

  function renderModelList() {
    el.modelList.innerHTML = "";
    if (!state.models.length) {
      const div = document.createElement("div");
      div.className = "model-empty";
      div.textContent = state.online ? "Aucun modèle installé." : "Serveur hors ligne.";
      el.modelList.appendChild(div);
      return;
    }

    for (const m of state.models) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "model-option" + (m.name === state.selectedModel ? " active" : "");

      const name = document.createElement("span");
      name.className = "model-option-name";
      name.textContent = m.name;

      const size = document.createElement("span");
      size.className = "model-option-size";
      size.textContent = formatSize(m.size);

      btn.append(name, size);
      btn.addEventListener("click", () => {
        state.selectedModel = m.name;
        state.preloadAttemptedFor = "";
        if (state.currentConv) state.currentConv.model = m.name;
        updateModelSubtitle();
        renderModelList();
        closeModelPopover();
        invoke("save_settings", {
          settings: { ...state.settings, default_model: m.name },
        })
          .then((s) => (state.settings = s))
          .catch(() => {});
      });
      el.modelList.appendChild(btn);
    }
  }

  function toggleModelPopover() {
    const opening = el.modelPopover.classList.contains("hidden");
    el.modelPopover.classList.toggle("hidden");
    if (opening) refreshLoadedModels();
  }

  function closeModelPopover() {
    el.modelPopover.classList.add("hidden");
  }

  // Tiroir Historique
  function openHistory() {
    closeModelPopover();
    el.historyBackdrop.classList.remove("hidden");
    el.historyDrawer.classList.remove("hidden");
    loadConversationList();
    setTimeout(() => el.searchInput.focus(), 50);
  }

  function closeHistory() {
    el.historyBackdrop.classList.add("hidden");
    el.historyDrawer.classList.add("hidden");
  }

  async function loadConversationList() {
    try {
      state.conversations = await invoke("list_conversations");
      renderConversationList();
    } catch (err) {
      showToast("Erreur historique : " + err, true);
    }
  }

  function renderConversationList() {
    const q = state.searchQuery.trim().toLowerCase();
    const filtered = q
      ? state.conversations.filter((c) => c.title.toLowerCase().includes(q))
      : state.conversations;

    el.convList.innerHTML = "";
    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "conv-empty";
      empty.textContent = q ? "Aucun résultat." : "Aucune conversation enregistrée.";
      el.convList.appendChild(empty);
      return;
    }

    for (const conv of filtered) {
      const item = document.createElement("div");
      item.className = "conv-item" + (state.currentConv && state.currentConv.id === conv.id ? " active" : "");

      const title = document.createElement("span");
      title.className = "conv-item-title";
      title.textContent = conv.title;
      title.title = conv.title;

      const actions = document.createElement("div");
      actions.className = "conv-item-actions";

      const renameBtn = document.createElement("button");
      renameBtn.type = "button";
      renameBtn.className = "conv-action-btn";
      renameBtn.title = "Renommer";
      renameBtn.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>`;
      renameBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        renameConversation(conv.id, conv.title);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "conv-action-btn danger";
      delBtn.title = "Supprimer";
      delBtn.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>`;
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteConversation(conv.id);
      });

      actions.append(renameBtn, delBtn);
      item.append(title, actions);
      item.addEventListener("click", () => {
        selectConversation(conv.id);
        closeHistory();
      });
      el.convList.appendChild(item);
    }
  }

  async function selectConversation(id) {
    if (state.streaming) await stopCurrentGeneration();
    try {
      const conv = await invoke("get_conversation", { id });
      if (!conv) return;
      state.currentConv = conv;
      if (conv.model && state.models.some((m) => m.name === conv.model)) {
        state.selectedModel = conv.model;
        updateModelSubtitle();
        renderModelList();
      }
      renderConversationList();
      renderMessages();
      scrollToBottom(true);
    } catch (err) {
      showToast("Erreur d'ouverture : " + err, true);
    }
  }

  async function startNewChat() {
    if (state.streaming) await stopCurrentGeneration();
    closeHistory();
    state.currentConv = null;
    renderConversationList();
    renderMessages();
    el.promptInput.focus();
  }

  async function renameConversation(id, currentTitle) {
    const next = window.prompt("Nouveau titre :", currentTitle);
    if (next === null) return;
    const clean = next.trim();
    if (!clean) return;
    try {
      await invoke("rename_conversation", { id, title: clean });
      if (state.currentConv && state.currentConv.id === id) {
        state.currentConv.title = clean;
      }
      await loadConversationList();
    } catch (err) {
      showToast("Erreur : " + err, true);
    }
  }

  async function deleteConversation(id) {
    try {
      if (state.streaming && state.streaming.conversationId === id) {
        await stopCurrentGeneration();
      }
      await invoke("delete_conversation", { id });
      if (state.currentConv && state.currentConv.id === id) {
        state.currentConv = null;
        renderMessages();
      }
      await loadConversationList();
      showToast("Supprimée");
    } catch (err) {
      showToast("Erreur : " + err, true);
    }
  }

  // Rendu des messages (user = bulle grise droite, assistant = sans bulle, bordure gauche 2px #24272b)
  function renderMessages() {
    el.messagesContainer.innerHTML = "";
    const msgs = state.currentConv ? state.currentConv.messages : [];
    const hasMessages = msgs.length > 0;
    el.emptyState.classList.toggle("hidden", hasMessages);
    syncWilooPlacement(hasMessages);

    msgs.forEach((msg, index) => {
      const row = document.createElement("div");
      row.className = `message-row ${msg.role}`;
      row.dataset.index = String(index);

      if (msg.role === "user") {
        const bubble = document.createElement("div");
        bubble.className = "user-bubble";
        bubble.textContent = msg.content;
        row.appendChild(bubble);
      } else {
        const block = document.createElement("div");
        block.className = "assistant-block";

        const content = document.createElement("div");
        content.className = "assistant-content";

        const isStreamingThis =
          state.streaming &&
          state.currentConv &&
          state.streaming.conversationId === state.currentConv.id &&
          state.streaming.messageIndex === index;

        if (isStreamingThis && !msg.content) {
          content.innerHTML = `<div class="typing-dots"><span></span><span></span><span></span></div>`;
        } else {
          content.innerHTML =
            renderMarkdown(msg.content) +
            (isStreamingThis ? `<span class="streaming-cursor"></span>` : "");
        }

        block.appendChild(content);
        if (!isStreamingThis) {
          block.appendChild(buildMessageMeta(msg, index, msgs.length));
        }
        row.appendChild(block);
      }

      el.messagesContainer.appendChild(row);
    });
  }

  function buildMessageMeta(msg, index, total) {
    const meta = document.createElement("div");
    meta.className = "message-meta";

    if (msg.metrics && msg.metrics.eval_count && msg.metrics.eval_duration_ms) {
      const secs = (msg.metrics.eval_duration_ms / 1000).toFixed(1).replace(".", ",");
      const stat = document.createElement("span");
      stat.className = "meta-stat";
      stat.textContent = `${msg.metrics.eval_count} tokens en ${secs} s`;
      meta.appendChild(stat);
    } else if (msg.metrics && msg.metrics.tokens_per_sec) {
      const stat = document.createElement("span");
      stat.className = "meta-stat";
      stat.textContent = `${msg.metrics.tokens_per_sec.toFixed(1).replace(".", ",")} tok/s`;
      meta.appendChild(stat);
    }

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "meta-action";
    copyBtn.innerHTML = `${COPY_ICON}<span>Copier</span>`;
    copyBtn.addEventListener("click", () => copyText(msg.content, "Réponse copiée"));
    meta.appendChild(copyBtn);

    if (index === total - 1 && !state.streaming) {
      const regenBtn = document.createElement("button");
      regenBtn.type = "button";
      regenBtn.className = "meta-action";
      regenBtn.textContent = "Régénérer";
      regenBtn.addEventListener("click", regenerateLast);
      meta.appendChild(regenBtn);
    }

    if (msg.stopped) {
      const tag = document.createElement("span");
      tag.className = "stopped-tag";
      tag.textContent = "interrompu";
      meta.appendChild(tag);
    }

    return meta;
  }

  function updateStreamingDom() {
    if (!state.streaming || !state.currentConv) return;
    const { messageIndex } = state.streaming;
    const msg = state.currentConv.messages[messageIndex];
    const row = el.messagesContainer.querySelector(`.message-row[data-index="${messageIndex}"]`);
    if (!row || !msg) return;

    const content = row.querySelector(".assistant-content");
    if (!content) return;
    content.innerHTML = renderMarkdown(msg.content) + `<span class="streaming-cursor"></span>`;
    scrollToBottom(false);
  }

  function scrollToBottom(force) {
    if (force || state.autoScroll) {
      el.viewport.scrollTop = el.viewport.scrollHeight;
    }
  }

  function updateSendButtonState() {
    const hasContent = el.promptInput.value.trim().length > 0;
    const isStreaming = !!state.streaming;
    el.sendBtn.disabled = !hasContent && !isStreaming;
  }

  function setStreamingUi(isStreaming) {
    el.sendBtn.classList.toggle("streaming", isStreaming);
    el.sendBtn.title = isStreaming ? "Arrêter" : "Envoyer";
    el.sendBtn.setAttribute("aria-label", isStreaming ? "Arrêter" : "Envoyer");
    el.sendBtn.querySelector(".icon-send").classList.toggle("hidden", isStreaming);
    el.sendBtn.querySelector(".icon-stop").classList.toggle("hidden", !isStreaming);
    updateSendButtonState();
  }

  async function sendMessage(text) {
    const clean = text.trim();
    if (!clean || state.streaming) return;

    if (!state.selectedModel) {
      showToast("Aucun modèle Ollama sélectionné.", true);
      return;
    }

    if (!state.currentConv) {
      const now = Date.now();
      state.currentConv = {
        id: uuid(),
        title: deriveTitle(clean),
        title_manual: false,
        model: state.selectedModel,
        system_prompt: "",
        created_at: now,
        updated_at: now,
        messages: [],
      };
    } else if (state.currentConv.messages.length === 0 && !state.currentConv.title_manual) {
      state.currentConv.title = deriveTitle(clean);
    }

    const isFirstTurn = state.currentConv.messages.length === 0;
    const shouldAutoTitle = isFirstTurn && !state.currentConv.title_manual;
    state.currentConv.model = state.selectedModel;

    const userMsg = {
      id: uuid(),
      role: "user",
      content: clean,
      created_at: Date.now(),
      stopped: false,
    };

    const assistantMsg = {
      id: uuid(),
      role: "assistant",
      content: "",
      created_at: Date.now(),
      stopped: false,
    };

    const historyForApi = state.currentConv.messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    historyForApi.push({ role: "user", content: clean });

    state.currentConv.messages.push(userMsg, assistantMsg);
    const assistantIndex = state.currentConv.messages.length - 1;

    await invoke("save_conversation", { conversation: state.currentConv });
    await loadConversationList();

    const requestId = uuid();
    state.streaming = {
      requestId,
      conversationId: state.currentConv.id,
      messageIndex: assistantIndex,
      rafPending: false,
      autoTitleUserMsg: shouldAutoTitle ? clean : null,
      modelUsed: state.selectedModel,
    };

    state.autoScroll = true;
    setStreamingUi(true);
    reactWilooToText(
      state.currentConv?.messages?.[state.currentConv.messages.length - 2]?.content || ""
    );
    updateModelSubtitle();
    renderMessages();
    scrollToBottom(true);

    try {
      await invoke("start_chat_stream", {
        requestId,
        conversationId: state.currentConv.id,
        model: state.selectedModel,
        messages: historyForApi,
        systemPrompt: state.currentConv.system_prompt || null,
      });
    } catch (err) {
      finishStream(true, null, String(err));
    }
  }

  async function regenerateLast() {
    if (state.streaming || !state.currentConv || !state.currentConv.messages.length) return;
    const msgs = state.currentConv.messages;
    if (msgs[msgs.length - 1].role === "assistant") msgs.pop();
    if (!msgs.length || msgs[msgs.length - 1].role !== "user") return;

    const assistantMsg = {
      id: uuid(),
      role: "assistant",
      content: "",
      created_at: Date.now(),
      stopped: false,
    };

    const historyForApi = msgs.map((m) => ({ role: m.role, content: m.content }));
    msgs.push(assistantMsg);
    const assistantIndex = msgs.length - 1;
    const isFirstTurn = msgs.length === 2 && msgs[0].role === "user";
    const regenAutoTitle =
      isFirstTurn && !state.currentConv.title_manual ? msgs[0].content : null;

    const requestId = uuid();
    state.streaming = {
      requestId,
      conversationId: state.currentConv.id,
      messageIndex: assistantIndex,
      rafPending: false,
      autoTitleUserMsg: regenAutoTitle,
      modelUsed: state.selectedModel,
    };

    state.autoScroll = true;
    setStreamingUi(true);
    reactWilooToText(
      state.currentConv?.messages?.[state.currentConv.messages.length - 2]?.content || ""
    );
    updateModelSubtitle();
    renderMessages();
    scrollToBottom(true);

    try {
      await invoke("start_chat_stream", {
        requestId,
        conversationId: state.currentConv.id,
        model: state.selectedModel,
        messages: historyForApi,
        systemPrompt: state.currentConv.system_prompt || null,
      });
    } catch (err) {
      finishStream(true, null, String(err));
    }
  }

  async function stopCurrentGeneration() {
    if (!state.streaming) return;
    const reqId = state.streaming.requestId;
    try {
      await invoke("stop_generation", { requestId: reqId });
    } catch {
      finishStream(true, null, null);
    }
  }

  async function finishStream(stopped, metrics, errorMessage) {
    const active = state.streaming;
    if (!active) return;
    state.streaming = null;
    setStreamingUi(false);

    let assistantFinalContent = "";
    if (state.currentConv && state.currentConv.id === active.conversationId) {
      const msg = state.currentConv.messages[active.messageIndex];
      if (msg) {
        msg.stopped = !!stopped;
        if (metrics) msg.metrics = metrics;
        if (errorMessage) {
          msg.content = msg.content
            ? `${msg.content}\n\n**Erreur :** ${errorMessage}`
            : `**Erreur :** ${errorMessage}`;
          showToast(errorMessage, true);
        } else {
          assistantFinalContent = msg.content;
        }
      }
      renderMessages();
      scrollToBottom(false);

      try {
        await invoke("save_conversation", { conversation: state.currentConv });
        await loadConversationList();
      } catch (err) {
        showToast("Erreur de sauvegarde : " + err, true);
      }
    }

    refreshLoadedModels();

    const wiloo = window.Wiloo3D && window.Wiloo3D.get();
    if (wiloo && !errorMessage && !stopped && assistantFinalContent.trim().length > 0) {
      wiloo.triggerBurst("happy", 1.45);
    }

    // Nommage automatique par l'IA après la première réponse (non bloquant)
    if (
      active.autoTitleUserMsg &&
      !errorMessage &&
      assistantFinalContent.trim().length > 0
    ) {
      invoke("generate_conversation_title", {
        conversationId: active.conversationId,
        model: active.modelUsed || state.selectedModel,
        userMessage: active.autoTitleUserMsg,
        assistantMessage: assistantFinalContent,
      }).catch(() => {});
    }
  }

  // Paramètres
  function openSettings() {
    closeModelPopover();
    el.settingUrl.value = state.settings.ollama_url;
    el.settingSystem.value = state.settings.system_prompt;
    el.settingTemp.value = String(state.settings.temperature);
    el.tempValue.textContent = Number(state.settings.temperature).toFixed(2);
    el.settingTopP.value = String(state.settings.top_p);
    el.topPValue.textContent = Number(state.settings.top_p).toFixed(2);
    el.settingCtx.value = String(state.settings.num_ctx);
    el.settingIdle.value = String(
      state.settings.idle_unload_minutes !== undefined ? state.settings.idle_unload_minutes : 3
    );
    el.settingAutoStart.checked = state.settings.auto_start_ollama !== false;
    el.settingUnloadExit.checked = state.settings.unload_on_exit !== false;
    el.testUrlResult.textContent = "";
    el.testUrlResult.className = "field-hint";
    el.settingsModal.classList.remove("hidden");
  }

  function closeSettings() {
    el.settingsModal.classList.add("hidden");
  }

  async function testUrl() {
    el.testUrlResult.textContent = "Test en cours…";
    el.testUrlResult.className = "field-hint";
    try {
      const health = await invoke("check_ollama", { baseUrl: el.settingUrl.value });
      if (health.online) {
        el.testUrlResult.textContent = `Connecté (Ollama v${health.version || "?"})`;
        el.testUrlResult.className = "field-hint ok";
      } else {
        el.testUrlResult.textContent = health.error || "Hors ligne";
        el.testUrlResult.className = "field-hint err";
      }
    } catch (err) {
      el.testUrlResult.textContent = String(err);
      el.testUrlResult.className = "field-hint err";
    }
  }

  async function saveSettings() {
    const next = {
      ollama_url: el.settingUrl.value.trim(),
      default_model: state.selectedModel || state.settings.default_model || "",
      system_prompt: el.settingSystem.value,
      temperature: parseFloat(el.settingTemp.value),
      top_p: parseFloat(el.settingTopP.value),
      num_ctx: parseInt(el.settingCtx.value, 10),
      auto_start_ollama: el.settingAutoStart.checked,
      idle_unload_minutes: parseInt(el.settingIdle.value, 10),
      unload_on_exit: el.settingUnloadExit.checked,
    };
    try {
      state.settings = await invoke("save_settings", { settings: next });
      closeSettings();
      showToast("Paramètres enregistrés");
      await checkAndLoadModels();
    } catch (err) {
      showToast("Erreur : " + err, true);
    }
  }

  function autoResizeTextarea() {
    el.promptInput.style.height = "auto";
    const h = Math.min(el.promptInput.scrollHeight, 160);
    el.promptInput.style.height = h + "px";
    el.composerPill.classList.toggle("multiline", h > 30);
  }

  function bindEvents() {
    el.endpointSettingsBtn.addEventListener("click", openSettings);
    el.settingsBtn.addEventListener("click", openSettings);
    el.closeSettingsBtn.addEventListener("click", closeSettings);
    el.cancelSettingsBtn.addEventListener("click", closeSettings);
    el.saveSettingsBtn.addEventListener("click", saveSettings);
    el.testUrlBtn.addEventListener("click", testUrl);

    el.settingsModal.addEventListener("click", (e) => {
      if (e.target === el.settingsModal) closeSettings();
    });

    el.settingTemp.addEventListener("input", () => {
      el.tempValue.textContent = parseFloat(el.settingTemp.value).toFixed(2);
    });
    el.settingTopP.addEventListener("input", () => {
      el.topPValue.textContent = parseFloat(el.settingTopP.value).toFixed(2);
    });

    el.modelTrigger.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleModelPopover();
    });
    el.refreshModelsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      checkAndLoadModels(true);
    });
    el.unloadBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        await invoke("unload_all_models");
        state.preloadAttemptedFor = "";
        showToast("RAM libérée");
      } catch (err) {
        showToast("Erreur : " + err, true);
      }
    });
    document.addEventListener("click", (e) => {
      if (!el.modelPopover.classList.contains("hidden") && !e.target.closest(".endpoint-block")) {
        closeModelPopover();
      }
    });

    el.historyBtn.addEventListener("click", openHistory);
    el.closeHistoryBtn.addEventListener("click", closeHistory);
    el.historyBackdrop.addEventListener("click", closeHistory);
    el.newChatBtn.addEventListener("click", startNewChat);
    el.drawerNewChatBtn.addEventListener("click", startNewChat);
    el.retryBtn.addEventListener("click", () => checkAndLoadModels(true));

    el.searchInput.addEventListener("input", () => {
      state.searchQuery = el.searchInput.value;
      renderConversationList();
    });

    el.viewport.addEventListener("scroll", () => {
      const dist = el.viewport.scrollHeight - el.viewport.scrollTop - el.viewport.clientHeight;
      state.autoScroll = dist < 80;
    });

    el.promptInput.addEventListener("input", () => {
      autoResizeTextarea();
      updateSendButtonState();
      if (el.promptInput.value.trim().length > 0) {
        triggerPreloadIfNeeded();
      }
    });
    el.promptInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (!state.streaming) el.composerForm.requestSubmit();
      }
    });

    el.composerForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (state.streaming) {
        await stopCurrentGeneration();
        return;
      }
      const val = el.promptInput.value;
      if (!val.trim()) return;
      el.promptInput.value = "";
      autoResizeTextarea();
      updateSendButtonState();
      await sendMessage(val);
    });

    el.messagesContainer.addEventListener("click", (e) => {
      const btn = e.target.closest(".copy-code-btn");
      if (!btn) return;
      const code = btn.closest(".code-block")?.querySelector("pre code")?.textContent || "";
      copyText(code, "Code copié");
      const prev = btn.textContent;
      btn.textContent = "Copié";
      setTimeout(() => (btn.textContent = prev), 1200);
    });

    document.querySelectorAll(".starter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        el.promptInput.value = chip.getAttribute("data-prompt") || "";
        autoResizeTextarea();
        updateSendButtonState();
        el.promptInput.focus();
      });
    });

    window.addEventListener("keydown", (e) => {
      if (e.ctrlKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        startNewChat();
      } else if (e.ctrlKey && e.key === ",") {
        e.preventDefault();
        openSettings();
      } else if (e.ctrlKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openHistory();
      } else if (e.key === "Escape") {
        if (!el.settingsModal.classList.contains("hidden")) {
          closeSettings();
        } else if (!el.historyDrawer.classList.contains("hidden")) {
          closeHistory();
        } else if (!el.modelPopover.classList.contains("hidden")) {
          closeModelPopover();
        } else if (state.streaming) {
          stopCurrentGeneration();
        }
      }
    });
  }

  async function init() {
    bindEvents();
    updateSendButtonState();

    await listen("chat-stream", (event) => {
      const payload = event.payload;
      if (!payload || !state.streaming) return;
      if (payload.request_id !== state.streaming.requestId) return;

      if (payload.type === "token") {
        if (state.currentConv && state.currentConv.id === payload.conversation_id) {
          const msg = state.currentConv.messages[state.streaming.messageIndex];
          if (msg) {
            msg.content += payload.content;
            if (!state.streaming.rafPending) {
              state.streaming.rafPending = true;
              requestAnimationFrame(() => {
                if (state.streaming) {
                  state.streaming.rafPending = false;
                  updateStreamingDom();
                }
              });
            }
          }
        }
      } else if (payload.type === "done") {
        finishStream(payload.stopped, payload.metrics, null);
      } else if (payload.type === "error") {
        finishStream(false, null, payload.message);
      }
    });

    await listen("ollama-lifecycle", (event) => {
      const p = event.payload;
      if (!p) return;
      if (p.type === "preloading") {
        state.preloadingModel = p.model;
        updateModelSubtitle();
        updateRamStatus();
      } else if (p.type === "loaded") {
        state.preloadingModel = null;
        refreshLoadedModels();
      } else if (p.type === "unloaded") {
        state.preloadingModel = null;
        state.loadedModels = [];
        state.preloadAttemptedFor = "";
        updateRamStatus();
        updateModelSubtitle();
        if (p.reason === "idle") {
          showToast("Modèle mis en veille (RAM libérée)");
        }
      } else if (p.type === "auto_started") {
        showToast("Ollama démarré automatiquement");
      } else if (p.type === "title_updated") {
        if (state.currentConv && state.currentConv.id === p.conversation_id) {
          state.currentConv.title = p.title;
        }
        loadConversationList();
      }
    });

    try {
      state.settings = await invoke("get_settings");
      state.selectedModel = state.settings.default_model || "";
      updateEndpointDisplay();
    } catch (err) {
      showToast("Erreur lecture paramètres : " + err, true);
    }

    await Promise.all([loadConversationList(), checkAndLoadModels(true)]);
    renderMessages();
    syncWilooMood();
  }

  init();
})();
