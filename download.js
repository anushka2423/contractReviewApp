// Download Responses: exports saved chats from Supabase `chat_messages` as config.json.
// Uses only the anon key and the existing public SELECT policy.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var dialog = $("download-dialog");
  var openBtn = $("download-btn");
  var loading = $("download-loading");
  var message = $("download-message");
  var messageText = $("download-message-text");
  var retryBtn = $("download-retry");
  var choices = $("download-choices");
  var countEl = $("download-count");
  var errorEl = $("download-error");
  var buttons = Array.prototype.slice.call(choices.querySelectorAll("[data-n]"));

  var total = 0;
  var working = false;   // blocks double-clicks while a download is being prepared
  var requestId = 0;     // ignores stale count responses

  function show(which) {
    loading.hidden = which !== "loading";
    message.hidden = which !== "message";
    choices.hidden = which !== "choices";
  }

  function showMessage(text, canRetry) {
    messageText.textContent = text;
    retryBtn.hidden = !canRetry;
    show("message");
  }

  function loadCount() {
    var id = ++requestId;
    errorEl.hidden = true;
    show("loading");
    window.AppSupabase.count("chat_messages").then(function (n) {
      if (id !== requestId) return;
      total = n;
      if (!n) return showMessage("There are no saved responses to download yet.", false);
      countEl.textContent = n + (n === 1 ? " saved response" : " saved responses") + " available.";
      buttons.forEach(function (b) {
        var want = b.dataset.n === "all" ? n : Number(b.dataset.n);
        b.disabled = want > n; // presets larger than what exists are disabled
      });
      show("choices");
    }).catch(function (err) {
      console.warn("[download] count failed:", err && err.message);
      if (id === requestId) showMessage("We couldn’t check your saved responses. Please try again.", true);
    });
  }

  // Newest `n` rows (paged, because Supabase returns at most 1000 per request).
  function fetchLatest(n) {
    var PAGE = 1000, rows = [];
    function next() {
      var size = Math.min(PAGE, n - rows.length);
      if (size <= 0) return Promise.resolve(rows);
      return window.AppSupabase.select("chat_messages", {
        select: "question,response,citation,reasoning",
        order: "created_at.desc",
        limit: size,
        offset: rows.length
      }).then(function (page) {
        rows = rows.concat(page);
        return page.length < size ? rows : next();
      });
    }
    return next();
  }

  function saveFile(items) {
    var blob = new Blob([JSON.stringify(items, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "config.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function download(n) {
    if (working) return;
    working = true;
    errorEl.hidden = true;
    buttons.forEach(function (b) { b.disabled = true; });
    fetchLatest(n).then(function (rows) {
      if (!rows.length) throw new Error("No rows returned");
      rows.reverse(); // newest-first fetch -> oldest first, the order they were asked
      saveFile(rows.map(function (r) {
        return {
          question: r.question,
          response: r.response,
          citation: Array.isArray(r.citation) ? r.citation : [],
          reasoning: r.reasoning || ""
        };
      }));
      dialog.close();
    }).catch(function (err) {
      console.warn("[download] failed:", err && err.message);
      errorEl.textContent = "We couldn’t download your responses. Nothing was saved. Please try again.";
      errorEl.hidden = false;
    }).then(function () {
      working = false;
      buttons.forEach(function (b) {
        var want = b.dataset.n === "all" ? total : Number(b.dataset.n);
        b.disabled = want > total;
      });
    });
  }

  buttons.forEach(function (b) {
    b.addEventListener("click", function () {
      download(b.dataset.n === "all" ? total : Number(b.dataset.n));
    });
  });
  openBtn.addEventListener("click", function () { dialog.showModal(); loadCount(); });
  retryBtn.addEventListener("click", loadCount);
  $("download-close").addEventListener("click", function () { dialog.close(); });
  dialog.addEventListener("mousedown", function (e) { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", function () { requestId++; openBtn.focus(); });
})();
