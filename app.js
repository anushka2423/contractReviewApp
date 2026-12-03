(function () {
  var CFG = window.APP_CONFIG || {};
  // Ingestion: receives the PDF once, right after upload. Chat: only the typed message.
  var INGEST_URL = CFG.INGEST_URL;
  var CHAT_URL = CFG.CHAT_URL;

  var $ = function (id) { return document.getElementById(id); };
  var dropzone = $("dropzone");
  var fileInput = $("file-input");
  var uploadBtn = $("upload-btn");
  var frame = $("pdf-frame");
  var clearBtn = $("clear-btn");
  var errorEl = $("upload-error");
  var topbarFile = $("topbar-file");
  var fileMeta = $("file-meta");
  var form = $("chat-form");
  var input = $("chat-input");
  var sendBtn = $("send-btn");
  var messages = $("messages");
  var frontDoor = $("front-door");
  var openTab = $("open-tab");
  var docStatus = $("doc-status");
  var chatStatus = $("chat-status");
  var chatEmpty = $("chat-empty");
  var suggestions = $("suggestions");
  var workspace = $("workspace");
  var agentSelect = $("agent-select");
  var foundryNote = $("foundry-note");

  // Foundry Agent = the model deployment on the Azure OpenAI endpoint, called straight from the browser.
  var FCFG = window.FOUNDRY_CONFIG || {};
  var foundryConfigured = !!(FCFG.AZURE_API_KEY && FCFG.AZURE_OPENAI_ENDPOINT && FCFG.AZURE_MODEL);
  var AGENT_LABELS = { n8n: "n8n Agent", foundry: "Foundry Agent" };
  var PDFJS_BASE = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";

  var currentUrl = null;
  var currentFile = null;
  var currentContract = "Untitled contract"; // name used to save/load chat history
  var busy = false;
  var agent = "n8n";        // which agent answers: "n8n" or "foundry"
  var n8nState = "idle";    // n8n indexing of the current file: idle | indexing | ready | failed
  var ingestToken = 0;      // identifies the latest upload, so stale results are ignored
  var priorFor = -1;        // upload token whose earlier conversation was already shown
  var suggestionsOff = false;
  var pdfTextCache = null;  // { file, promise } so each PDF is extracted once
  var pdfJsPromise = null;
  var placeholderText = input.placeholder;

  /* ---------- Contract upload & preview ---------- */

  function formatSize(bytes) {
    if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function showError(text) {
    errorEl.textContent = text;
    errorEl.hidden = !text;
  }

  // "Master Services Agreement.pdf" -> "Master Services Agreement"
  function contractName(fileName) {
    var n = String(fileName || "").replace(/\.[^./\\]+$/, "").trim();
    return n || "Untitled contract";
  }

  function loadFile(file) {
    if (!file) return;
    var isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      showError("That doesn’t look like a PDF. Please choose a .pdf file.");
      return;
    }
    showError("");
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    currentUrl = URL.createObjectURL(file);
    currentFile = file;
    currentContract = contractName(file.name);
    ingestToken++;            // invalidates any earlier upload's async work
    n8nState = "idle";
    pdfTextCache = null;
    suggestionsOff = false;

    frame.src = currentUrl;
    frame.hidden = false;
    dropzone.hidden = true;
    frontDoor.hidden = true;
    openTab.href = currentUrl;
    openTab.hidden = false;

    topbarFile.textContent = file.name;
    topbarFile.title = file.name;
    fileMeta.textContent = file.name + " · " + formatSize(file.size);
    fileMeta.hidden = false;
    clearBtn.hidden = false;
    uploadBtn.textContent = "Replace contract";

    if (agent === "n8n") {
      ingest(file);
    } else {
      // Foundry reads the PDF text itself: no n8n ingest. Just load and preview.
      chatEmpty.hidden = true;
      addMessage("Loaded “" + file.name + "”. The Foundry agent will read its text when you ask.", "bot");
      maybeLoadPrior();
    }
    syncUI();
  }

  function maybeLoadPrior() {
    if (!currentFile || priorFor === ingestToken) return;
    priorFor = ingestToken;
    loadPrior(ingestToken, currentContract);
  }

  // Send the PDF once to the ingestion webhook; n8n chat stays disabled until it succeeds.
  // A failure here only affects n8n: the PDF stays loaded for the Foundry agent.
  function ingest(file) {
    var token = ingestToken;
    n8nState = "indexing";
    chatEmpty.hidden = true;
    var status = addMessage("Indexing contract…", "bot");
    syncUI();

    var body = new FormData();
    body.append("data", file, file.name);

    fetch(INGEST_URL, { method: "POST", body: body })
      .then(function (res) {
        if (!res.ok) throw new Error("The server returned " + res.status + ".");
      })
      .then(function () {
        if (token !== ingestToken) return;
        n8nState = "ready";
        status.textContent = "Loaded “" + file.name + "”. What would you like to know?";
        syncUI();
        if (agent === "n8n") input.focus();
        maybeLoadPrior();
      })
      .catch(function (err) {
        if (token !== ingestToken) return;
        n8nState = "failed";
        status.className = "msg bot error";
        status.textContent = "Sorry, I couldn’t index that contract for the n8n agent. " + (err.message || "") +
          " The PDF is still loaded; switch agents or upload it again.";
        syncUI();
      });
  }

  function clearFile(keepToken) {
    if (keepToken !== true) ingestToken++; // cancel any in-flight indexing
    n8nState = "idle";
    pdfTextCache = null;
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    currentUrl = null;
    currentFile = null;
    currentContract = "Untitled contract";
    frame.removeAttribute("src");
    frame.hidden = true;
    dropzone.hidden = false;
    frontDoor.hidden = false;
    openTab.hidden = true;
    openTab.removeAttribute("href");
    fileInput.value = "";
    topbarFile.textContent = "No contract loaded";
    topbarFile.removeAttribute("title");
    fileMeta.hidden = true;
    clearBtn.hidden = true;
    uploadBtn.textContent = "Upload contract";
    syncUI();
  }

  function pickFile() { fileInput.click(); }

  uploadBtn.addEventListener("click", pickFile);
  dropzone.addEventListener("click", pickFile);
  dropzone.addEventListener("keydown", function (e) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pickFile();
    }
  });
  fileInput.addEventListener("change", function () {
    loadFile(fileInput.files[0]);
    fileInput.value = ""; // allow re-selecting the same file
  });
  clearBtn.addEventListener("click", function () { clearFile(); });

  ["dragenter", "dragover"].forEach(function (type) {
    dropzone.addEventListener(type, function (e) {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach(function (type) {
    dropzone.addEventListener(type, function (e) {
      e.preventDefault();
      dropzone.classList.remove("dragover");
    });
  });
  dropzone.addEventListener("drop", function (e) {
    loadFile(e.dataTransfer.files[0]);
  });

  // Dropping a file anywhere else shouldn't navigate the browser away.
  ["dragover", "drop"].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (!dropzone.contains(e.target)) e.preventDefault();
    });
  });

  /* ---------- Chat ---------- */

  function addMessage(text, who) {
    var el = document.createElement("div");
    el.className = "msg " + who;
    el.textContent = text;
    messages.appendChild(el);
    messages.scrollTop = messages.scrollHeight;
    return el;
  }

  function addTyping() {
    var el = document.createElement("div");
    el.className = "msg bot typing";
    el.setAttribute("aria-label", "Assistant is typing");
    el.innerHTML = "<span></span><span></span><span></span>";
    messages.appendChild(el);
    messages.scrollTop = messages.scrollHeight;
    return el;
  }

  function svgChevron() {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", "14"); svg.setAttribute("height", "14");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "source-chev");
    var p = document.createElementNS(ns, "path");
    p.setAttribute("d", "m6 9 6 6 6-6");
    svg.appendChild(p);
    return svg;
  }

  // Assistant reply: answer first, then compact expandable sources, then collapsed reasoning.
  // Sources and reasoning render only when the response contains them.
  function addAnswer(data, container) {
    container = container || messages;
    var el = document.createElement("div");
    el.className = "msg bot answer";

    var head = document.createElement("div");
    head.className = "answer-head";
    head.appendChild(document.createTextNode("Assistant "));
    var tag = document.createElement("span");
    tag.className = "agent-tag";
    tag.textContent = AGENT_LABELS[data.agent] || AGENT_LABELS.n8n;
    head.appendChild(tag);
    el.appendChild(head);

    var main = document.createElement("div");
    main.className = "answer-text";
    main.textContent = data.response;
    el.appendChild(main);

    if (data.citation.length) {
      var box = document.createElement("div");
      box.className = "sources";
      var label = document.createElement("div");
      label.className = "answer-label";
      label.textContent = "Sources (" + data.citation.length + ")";
      box.appendChild(label);

      data.citation.forEach(function (c, i) {
        var row = document.createElement("button");
        row.type = "button";
        row.className = "source-row";
        row.setAttribute("aria-expanded", data.citation.length <= 2 ? "true" : "false");
        var chip = document.createElement("span");
        chip.className = "source-chip";
        chip.textContent = String(i + 1);
        var text = document.createElement("span");
        text.className = "source-text";
        text.textContent = c;
        row.appendChild(chip);
        row.appendChild(text);
        row.appendChild(svgChevron());
        row.addEventListener("click", function () {
          row.setAttribute("aria-expanded", row.getAttribute("aria-expanded") === "true" ? "false" : "true");
        });
        box.appendChild(row);
      });
      el.appendChild(box);
    }

    if (data.reasoning) {
      var det = document.createElement("details");
      det.className = "reasoning-box";
      var sum = document.createElement("summary");
      sum.textContent = "Show model reasoning";
      det.appendChild(sum);
      var r = document.createElement("div");
      r.className = "reasoning";
      r.textContent = data.reasoning;
      det.appendChild(r);
      el.appendChild(det);
    }

    if (data.trace) el.appendChild(traceBox(data.trace));

    container.appendChild(el);
    container.scrollTop = container.scrollHeight;
  }

  // One saved question/answer pair, rendered exactly like a live chat turn.
  function renderPair(container, row) {
    var u = document.createElement("div");
    u.className = "msg user";
    u.textContent = row.question;
    container.appendChild(u);
    addAnswer({
      response: row.response,
      citation: Array.isArray(row.citation) ? row.citation : [],
      reasoning: row.reasoning || "",
      agent: row.agent || "n8n"
    }, container);
  }

  // Fetch a contract's saved rows, oldest first (latest 200 kept).
  function fetchConversation(name) {
    return window.AppSupabase.select("chat_messages", {
      select: "question,response,citation,reasoning,created_at,agent",
      contract_name: "eq." + name,
      order: "created_at.desc",
      limit: 200
    }).then(function (rows) { return rows.reverse(); });
  }

  // On opening a contract, show earlier conversation about the same contract name.
  // Silent on failure: the chat works without it.
  function loadPrior(token, name) {
    if (!window.AppSupabase) return;
    fetchConversation(name).then(function (rows) {
      if (token !== ingestToken || !rows.length) return;
      suggestions.hidden = true;
      var note = document.createElement("div");
      note.className = "history-divider";
      note.textContent = "Previous conversation";
      messages.appendChild(note);
      rows.forEach(function (r) { renderPair(messages, r); });
      var end = document.createElement("div");
      end.className = "history-divider";
      end.textContent = "New questions";
      messages.appendChild(end);
      messages.scrollTop = messages.scrollHeight;
    }).catch(function (err) {
      console.warn("[chat_messages] history not loaded:", err && err.message);
    });
  }

  window.AppChat = { renderPair: renderPair, fetchConversation: fetchConversation };

  // Accept the documented shape; tolerate n8n wrapping it in an array.
  function normalize(payload) {
    if (Array.isArray(payload)) payload = payload[0];
    if (payload && typeof payload === "object" && typeof payload.response === "string") {
      return {
        response: payload.response,
        citation: Array.isArray(payload.citation)
          ? payload.citation.filter(function (c) { return typeof c === "string" && c; })
          : [],
        reasoning: typeof payload.reasoning === "string" ? payload.reasoning : ""
      };
    }
    throw new Error("Unexpected response format from the webhook.");
  }

  function askWebhook(message) {
    var body = new FormData();
    body.append("message", message);

    return fetch(CHAT_URL, { method: "POST", body: body }).then(function (res) {
      if (!res.ok) throw new Error("The server returned " + res.status + ".");
      return res.json();
    }).then(normalize);
  }

  // Save a finished question/answer to Supabase. Fire-and-forget: it never delays
  // or breaks the chat, and a failure is only logged (the user sees nothing).
  function saveChat(question, data, contract, which) {
    try {
      if (!window.AppSupabase) return;
      window.AppSupabase.insert("chat_messages", {
        contract_name: contract,
        agent: which,
        question: question,
        response: data.response,
        citation: data.citation.length ? data.citation : null,
        reasoning: data.reasoning ? data.reasoning : null
      }).catch(function (err) {
        console.warn("[chat_messages] not saved:", err && err.message);
      });
    } catch (err) {
      console.warn("[chat_messages] not saved:", err && err.message);
    }
  }

  // Badge text is derived from real state only.
  function setBadge(el, kind, text) {
    el.className = "badge badge--" + kind;
    el.textContent = text;
  }

  // Foundry chat works whenever it is configured (with or without a PDF);
  // n8n chat needs the current PDF to be indexed first.
  function chatEnabled() {
    if (agent === "foundry") return foundryConfigured;
    return !!currentFile && n8nState === "ready";
  }

  function refreshStatus() {
    if (agent === "foundry") {
      if (currentFile) { docStatus.hidden = false; setBadge(docStatus, "success", "PDF loaded"); }
      else docStatus.hidden = true;
      if (!foundryConfigured) setBadge(chatStatus, "danger", "Foundry not configured");
      else if (busy) setBadge(chatStatus, "info", "Thinking…");
      else setBadge(chatStatus, "success", currentFile ? "Ready" : "Ready · no PDF");
      return;
    }
    if (!currentFile) {
      docStatus.hidden = true;
      setBadge(chatStatus, "neutral", "Upload a contract first");
    } else if (n8nState === "indexing" || n8nState === "idle") {
      docStatus.hidden = false;
      setBadge(docStatus, "info", "Indexing…");
      setBadge(chatStatus, "info", "Indexing…");
    } else if (n8nState === "failed") {
      docStatus.hidden = false;
      setBadge(docStatus, "danger", "Not indexed");
      setBadge(chatStatus, "danger", "Indexing failed");
    } else {
      docStatus.hidden = false;
      setBadge(docStatus, "success", "Indexed");
      if (busy) setBadge(chatStatus, "info", "Thinking…");
      else setBadge(chatStatus, "success", "Ready");
    }
  }

  // One place that reconciles input, placeholder, note, suggestions and badges with the state.
  function syncUI() {
    var on = chatEnabled();
    input.disabled = !on;
    if (on) input.placeholder = placeholderText;
    else if (agent === "foundry") input.placeholder = "Foundry isn’t configured (see foundry-config.js)";
    else if (!currentFile) input.placeholder = "Upload a contract to start chatting…";
    else if (n8nState === "failed") input.placeholder = "Indexing failed. Switch agents or upload again…";
    else input.placeholder = "Indexing contract…";
    foundryNote.hidden = agent !== "foundry";
    agentSelect.disabled = busy;
    suggestions.hidden = !on || suggestionsOff;
    updateSendState();
  }

  function autosize() {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 144) + "px";
  }

  function updateSendState() {
    sendBtn.disabled = busy || !chatEnabled() || !input.value.trim();
    refreshStatus();
  }

  input.addEventListener("input", function () { autosize(); updateSendState(); });
  // Enter sends, Shift+Enter inserts a newline.
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!sendBtn.disabled) form.requestSubmit();
    }
  });
  // Suggested questions go through the normal send path.
  suggestions.addEventListener("click", function (e) {
    var chip = e.target.closest(".chip");
    if (!chip || !chatEnabled() || busy) return;
    input.value = chip.textContent;
    updateSendState();
    form.requestSubmit();
  });

  agentSelect.addEventListener("change", function () {
    agent = agentSelect.value === "foundry" ? "foundry" : "n8n";
    // Switching to n8n with a PDF that isn't indexed yet: run the existing ingest now.
    if (agent === "n8n" && currentFile && (n8nState === "idle" || n8nState === "failed")) ingest(currentFile);
    else syncUI();
    if (agent === "foundry") maybeLoadPrior();
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text || busy || !chatEnabled()) return;

    suggestionsOff = true;
    chatEmpty.hidden = true;
    addMessage(text, "user");
    input.value = "";
    autosize();
    runAsk(text, agent, currentContract, currentFile);
  });

  // Ask one agent, show the answer (and save it), or show that agent's error.
  function runAsk(text, which, contract, file) {
    busy = true;
    syncUI();
    var typing = addTyping();
    var p = which === "foundry" ? askFoundry(text, file) : askWebhook(text);

    p.then(function (data) {
        data.agent = which;
        addAnswer(data);                       // show the reply first
        saveChat(text, data, contract, which); // then save it, in the background
      })
      .catch(function (err) {
        if (which === "foundry") {
          addFoundryError(err, text, contract, file);
        } else {
          addMessage("Sorry, I couldn’t get an answer. " + (err.message || "") +
            " Your question is back in the box. Please try again.", "bot error");
          input.value = text; // restore the draft so nothing is lost
          autosize();
        }
      })
      .then(function () {
        typing.remove();
        busy = false;
        syncUI();
        input.focus();
      });
  }

  /* ---------- Foundry agent (Azure OpenAI Responses API, called from the browser) ---------- */

  var FOUNDRY_INSTRUCTIONS =
    "You are a contract review assistant. The user's message may begin with CONTRACT TEXT, " +
    "extracted from a PDF with each page marked as [Page N], followed by a QUESTION. " +
    "Answer only from the contract text. If the answer is not in it, say so. " +
    "Reply with ONLY a JSON object, with no markdown and no code fences, of the form " +
    "{\"response\": string, \"citation\": string[], \"reasoning\": string}. " +
    "Each citation must look like \"Page N: <short exact quote from that page>\". " +
    "Use an empty citation array if there is no contract text or nothing to cite.";

  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfJsPromise) {
      pdfJsPromise = new Promise(function (resolve, reject) {
        var s = document.createElement("script");
        s.src = PDFJS_BASE + "pdf.min.js";
        s.onload = function () {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_BASE + "pdf.worker.min.js";
          resolve(window.pdfjsLib);
        };
        s.onerror = function () { pdfJsPromise = null; reject(new Error("Couldn’t load the PDF reader.")); };
        document.head.appendChild(s);
      });
    }
    return pdfJsPromise;
  }

  async function extractPdfText(file) {
    var lib = await loadPdfJs();
    var pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
    var parts = [], body = 0;
    for (var n = 1; n <= pdf.numPages; n++) {
      var page = await pdf.getPage(n);
      var tc = await page.getTextContent();
      var t = tc.items.map(function (it) { return it.str + (it.hasEOL ? "\n" : " "); }).join("")
        .replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
      body += t.length;
      parts.push("[Page " + n + "]\n" + t);
    }
    var text = parts.join("\n\n");
    return { text: text, pages: pdf.numPages, chars: text.length, hasText: body > 0 };
  }

  // Extract once per file; a failed extraction is not cached, so Retry tries again.
  function getPdfText(file) {
    if (pdfTextCache && pdfTextCache.file === file) return pdfTextCache.promise;
    var promise = extractPdfText(file);
    pdfTextCache = { file: file, promise: promise };
    promise.catch(function () { if (pdfTextCache && pdfTextCache.promise === promise) pdfTextCache = null; });
    return promise;
  }

  function foundryError(message, status) {
    var e = new Error(message);
    e.status = status;
    return e;
  }

  // Accept clean JSON, JSON inside ``` fences, or JSON embedded in prose; otherwise plain text.
  function parseFoundryAnswer(text) {
    var candidates = [text.trim()];
    var fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) candidates.push(fence[1].trim());
    var a = text.indexOf("{"), b = text.lastIndexOf("}");
    if (a !== -1 && b > a) candidates.push(text.slice(a, b + 1));
    for (var i = 0; i < candidates.length; i++) {
      try {
        var obj = JSON.parse(candidates[i]);
        if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof obj.response === "string") {
          return {
            response: obj.response,
            citation: Array.isArray(obj.citation)
              ? obj.citation.filter(function (c) { return typeof c === "string" && c; }) : [],
            reasoning: typeof obj.reasoning === "string" ? obj.reasoning : ""
          };
        }
      } catch (e) { /* try the next candidate */ }
    }
    return { response: text.trim(), citation: [], reasoning: "" };
  }

  async function askFoundry(question, file) {
    var contract = null;
    if (file) {
      try { contract = await getPdfText(file); }
      catch (err) {
        throw foundryError("Couldn’t read the text of the contract PDF" +
          (err && err.message ? " (" + err.message + ")" : "") + ".", null);
      }
      if (!contract.hasText) contract = null; // e.g. a scanned PDF with no text layer
    }
    var userInput = contract ? "CONTRACT TEXT:\n" + contract.text + "\n\nQUESTION: " + question : question;

    var url = String(FCFG.AZURE_OPENAI_ENDPOINT).replace(/\/+$/, "") + "/responses";
    var started = performance.now();
    var res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "api-key": FCFG.AZURE_API_KEY },
        body: JSON.stringify({ model: FCFG.AZURE_MODEL, instructions: FOUNDRY_INSTRUCTIONS, input: userInput })
      });
    } catch (err) {
      throw foundryError("Couldn’t reach the Foundry agent. No response was received (network error).", null);
    }
    var latency = Math.round(performance.now() - started);
    if (!res.ok) {
      throw foundryError("Couldn’t reach the Foundry agent. Foundry returned HTTP " + res.status + ".", res.status);
    }
    var json;
    try { json = await res.json(); }
    catch (err) { throw foundryError("Couldn’t reach the Foundry agent. Foundry returned HTTP " + res.status + " with an unreadable body.", res.status); }

    var text = "";
    (Array.isArray(json.output) ? json.output : []).forEach(function (item) {
      if (item && item.type === "message" && Array.isArray(item.content)) {
        item.content.forEach(function (c) { if (c && typeof c.text === "string") text += c.text; });
      }
    });
    if (!text.trim()) {
      throw foundryError("Couldn’t reach the Foundry agent. Foundry returned HTTP " + res.status + " but no answer text.", res.status);
    }

    var data = parseFoundryAnswer(text);
    var u = json.usage || {};
    data.trace = {
      model: json.model || FCFG.AZURE_MODEL,
      status: res.status,
      latency: latency,
      contract: contract ? "Contract text: " + contract.pages + (contract.pages === 1 ? " page, " : " pages, ") + contract.chars + " chars"
        : (file ? "none sent (no extractable text in the PDF)" : "none sent"),
      tokens: u.total_tokens != null
        ? (u.input_tokens + " in + " + u.output_tokens + " out = " + u.total_tokens) : "n/a",
      responseId: json.id || "n/a",
      requestId: res.headers.get("x-request-id") || res.headers.get("apim-request-id") ||
        res.headers.get("x-ms-request-id") || "n/a"
    };
    return data;
  }

  function traceBox(t) {
    var det = document.createElement("details");
    det.className = "trace-box";
    var sum = document.createElement("summary");
    sum.textContent = "Trace";
    det.appendChild(sum);
    var dl = document.createElement("dl");
    dl.className = "trace-list";
    [["Model", t.model], ["HTTP status", String(t.status)], ["Latency", t.latency + " ms"],
     ["Contract", t.contract], ["Tokens", t.tokens], ["Response ID", t.responseId],
     ["Request ID", t.requestId]].forEach(function (r) {
      var dt = document.createElement("dt"); dt.textContent = r[0];
      var dd = document.createElement("dd"); dd.textContent = r[1];
      dl.appendChild(dt); dl.appendChild(dd);
    });
    det.appendChild(dl);
    return det;
  }

  // Foundry failure: say what happened, save nothing, and offer Retry with the same agent + question.
  function addFoundryError(err, text, contract, file) {
    var el = addMessage((err && err.message) || "Couldn’t reach the Foundry agent.", "bot error");
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-secondary retry-btn";
    btn.textContent = "Retry";
    btn.addEventListener("click", function () {
      if (busy) return;
      el.remove();
      runAsk(text, "foundry", contract, file);
    });
    el.appendChild(document.createElement("br"));
    el.appendChild(btn);
  }

  syncUI();

  /* ---------- Small screens: Document / Assistant switcher ---------- */
  function setView(view) {
    workspace.dataset.view = view;
    $("view-doc").setAttribute("aria-pressed", String(view === "document"));
    $("view-chat").setAttribute("aria-pressed", String(view === "assistant"));
  }
  $("view-doc").addEventListener("click", function () { setView("document"); });
  $("view-chat").addEventListener("click", function () { setView("assistant"); });
})();
