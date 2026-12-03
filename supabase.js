// Supabase client for this app (no login, public insert-only access).
//
// The app is plain HTML with no build step, so there are no env vars: the
// project URL and PUBLISHABLE key are read from window.APP_CONFIG (config.js). The publishable (anon) key is
// designed to be public; access is limited by the table policies (RLS).
// NEVER put a service-role / secret key in this file.
(function () {
  var CFG = window.APP_CONFIG || {};
  var SUPABASE_URL = CFG.SUPABASE_URL;
  var SUPABASE_PUBLISHABLE_KEY = CFG.SUPABASE_ANON_KEY;

  // Insert one row. "return=minimal" matters: the feedback table has no public
  // SELECT policy, so asking Supabase to send the new row back would fail.
  function insert(table, row) {
    return fetch(SUPABASE_URL + "/rest/v1/" + encodeURIComponent(table), {
      method: "POST",
      headers: {
        "apikey": SUPABASE_PUBLISHABLE_KEY,
        "Content-Type": "application/json",
        "Prefer": "return=minimal"
      },
      body: JSON.stringify(row)
    }).then(function (res) {
      if (res.ok) return;
      return res.text().then(function (text) {
        throw new Error("Supabase insert into " + table + " failed (" + res.status + "): " + text);
      });
    });
  }

  // Read rows (uses the anon key and the table's public SELECT policy only).
  // `params` is a plain object of PostgREST query parameters, e.g. {select: "a,b", limit: 10}.
  function select(table, params) {
    var qs = Object.keys(params || {}).map(function (k) {
      return encodeURIComponent(k) + "=" + encodeURIComponent(params[k]);
    }).join("&");
    return fetch(SUPABASE_URL + "/rest/v1/" + encodeURIComponent(table) + (qs ? "?" + qs : ""), {
      headers: { "apikey": SUPABASE_PUBLISHABLE_KEY }
    }).then(function (res) {
      if (res.ok) return res.json();
      return res.text().then(function (text) {
        throw new Error("Supabase read from " + table + " failed (" + res.status + "): " + text);
      });
    });
  }

  // Number of rows in a table (reads the Content-Range header; no rows are downloaded).
  function count(table) {
    return fetch(SUPABASE_URL + "/rest/v1/" + encodeURIComponent(table) + "?select=id", {
      method: "HEAD",
      headers: { "apikey": SUPABASE_PUBLISHABLE_KEY, "Prefer": "count=exact" }
    }).then(function (res) {
      if (!res.ok) throw new Error("Supabase count of " + table + " failed (" + res.status + ")");
      var total = (res.headers.get("Content-Range") || "").split("/")[1];
      var n = parseInt(total, 10);
      if (isNaN(n)) throw new Error("Supabase did not return a row count");
      return n;
    });
  }

  window.AppSupabase = { insert: insert, select: select, count: count };
})();
