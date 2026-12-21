// Popup: shown only when the extension icon (or Alt+Shift+G) is clicked.
//
// Nothing runs on the Google Maps page in the background: there is no
// content script, no panel inserted into the page, no DOM observer and
// no polling. On click, activeTab grants one-shot access to the current
// tab; the popup reads the tab URL and runs readPageDom() once in the
// page. That function only reads text (heading, address row, plus-code
// row, and the empty-point click card's coordinates) and never modifies
// the page. All computation happens here in the popup (lib/core.js).
// The one network call: when the page offers no locality name for the
// compound Plus Code (search-results list / map centre), the popup
// reverse-geocodes the coordinates via OpenStreetMap Nominatim so the
// local code can be shown with its locality. Nothing else is sent.
(function () {
  "use strict";

  var core = window.GmapsPlaceInfoCore;
  var app = document.getElementById("app");

  // Injected into the Maps tab for a single read. Must stay
  // self-contained (no references to popup scope) and read-only:
  // no element creation, insertion, removal or attribute changes.
  function readPageDom() {
    var name = null;
    var headings = document.querySelectorAll("h1");
    for (var i = 0; i < headings.length; i++) {
      var headingText = (headings[i].textContent || "").trim();
      if (headingText && headings[i].getClientRects().length > 0) {
        name = headingText;
        break;
      }
    }

    var oloc = document.querySelector('[data-item-id="oloc"]');
    var plusCodeText = oloc
      ? oloc.getAttribute("aria-label") || oloc.textContent
      : null;
    var addr = document.querySelector('[data-item-id="address"]');
    var address = addr
      ? (addr.getAttribute("aria-label") || addr.textContent || "")
          .replace(/^[^:：]{1,16}[:：]\s*/, "")
          .trim()
      : null;

    // Fallback for panels without the data-item-id rows (address
    // panels and the empty-point click card have no plus-code row).
    if (!plusCodeText || !address) {
      var leaves = document.querySelectorAll("div, span, button, a");
      for (var j = 0; j < leaves.length; j++) {
        if (leaves[j].childElementCount !== 0) continue;
        var leafText = (leaves[j].textContent || "").trim();
        if (leafText.length > 80) continue;
        if (
          !plusCodeText &&
          /^[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{2,}\s+\S+[市区町村]、\S+[都道府県]$/.test(
            leafText
          )
        ) {
          plusCodeText = leafText;
        } else if (!address && leafText.indexOf("〒") === 0) {
          address = leafText;
        }
        if (plusCodeText && address) break;
      }
    }

    // Clicking an empty point does not change the URL; Google shows a
    // bottom card with an address heading and a bare "lat, lon" text.
    var pinCoords = null;
    var coordRe = /^(-?\d{1,2}\.\d{4,}),\s*(-?\d{2,3}\.\d{4,})$/;
    var coordLeaves = document.querySelectorAll("div, span, button, a");
    var matches = [];
    for (var k = 0; k < coordLeaves.length && matches.length < 20; k++) {
      var node = coordLeaves[k];
      if (node.childElementCount !== 0) continue;
      var text = (node.textContent || "").trim();
      if (text.length > 32) continue;
      var m = text.match(coordRe);
      if (!m) continue;
      if (node.getClientRects().length === 0) continue;
      matches.push({ node: node, lat: Number(m[1]), lon: Number(m[2]) });
    }
    var best = null;
    matches.forEach(function (match) {
      var cardName = null;
      var ancestor = match.node;
      for (var depth = 0; depth < 8 && ancestor; depth++) {
        ancestor = ancestor.parentElement;
        if (!ancestor) break;
        if ((ancestor.textContent || "").length > 4000) break;
        var inner = ancestor.querySelectorAll("div, span, h1, h2");
        for (var n = 0; n < inner.length; n++) {
          var innerText = (inner[n].textContent || "").trim();
          if (
            innerText.indexOf("〒") === 0 &&
            innerText.length < 80 &&
            (!cardName || innerText.length < cardName.length)
          ) {
            cardName = innerText;
          }
        }
        if (cardName) break;
      }
      var score = cardName ? 1 : 0;
      if (!best || score > best.score) {
        best = { lat: match.lat, lon: match.lon, name: cardName, score: score };
      }
    });
    if (best) {
      pinCoords = { lat: best.lat, lon: best.lon, name: best.name };
    }

    return {
      name: name,
      plusCodeText: plusCodeText,
      address: address || null,
      pinCoords: pinCoords,
    };
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showMessage(text) {
    app.textContent = "";
    app.appendChild(el("p", "message", text));
  }

  function copyText(text, button) {
    var done = function () {
      var old = button.textContent;
      button.textContent = "コピー済み";
      button.classList.add("done");
      setTimeout(function () {
        button.textContent = old;
        button.classList.remove("done");
      }, 1200);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        fallbackCopy(text);
        done();
      });
    } else {
      fallbackCopy(text);
      done();
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch (e) {
      /* clipboard unavailable */
    }
    ta.remove();
  }

  function statusBadge(info) {
    if (info.kind === "directions") return ["目的地", false];
    if (info.coordSource === "place") return ["クリック中の場所", false];
    if (info.coordSource === "pin" || info.coordSource === "path") {
      return ["ピン／住所", false];
    }
    if (info.coordSource === "streetview") return ["ストリートビュー地点", true];
    return ["地図中心（場所未選択）", true];
  }

  function render(info, opts) {
    opts = opts || {};
    app.textContent = "";

    var head = el("div", "head");
    head.appendChild(el("span", "title", "地点情報"));
    var badge = statusBadge(info);
    head.appendChild(el("span", "badge" + (badge[1] ? " warn" : ""), badge[0]));
    app.appendChild(head);

    var rows = el("div", "rows");
    var goName = info.defaultGoName || "";

    // Editable name used for the go.usuiensan.dev link.
    var nameRow = el("div", "row");
    var nameMain = el("div");
    nameMain.appendChild(el("div", "label", "名称"));
    var nameInput = el("input", "name");
    nameInput.value = goName;
    nameInput.placeholder = "goリンクに使う名称";
    nameInput.addEventListener("input", function () {
      goName = nameInput.value;
      updateGoRow();
    });
    nameMain.appendChild(nameInput);
    nameRow.appendChild(nameMain);
    nameRow.appendChild(el("span"));
    rows.appendChild(nameRow);

    var goValueCell = null;
    var goCopyBtn = null;
    function currentGoUrl() {
      return core.buildGoUrl(goName || info.defaultGoName, info.lat, info.lon);
    }
    function updateGoRow() {
      if (!goValueCell) return;
      var url = currentGoUrl();
      goValueCell.textContent = "";
      var a = el("a", null, url);
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener";
      goValueCell.appendChild(a);
      goCopyBtn.onclick = function () {
        copyText(url, goCopyBtn);
      };
    }

    function addRow(label, value, opts) {
      opts = opts || {};
      var row = el("div", "row");
      var main = el("div");
      main.appendChild(el("div", "label", label));
      var cell = el("div", "value" + (opts.mono ? " mono" : ""));
      main.appendChild(cell);
      row.appendChild(main);
      if (value === null || value === undefined || value === "") {
        cell.appendChild(el("span", "none", opts.noneText || "なし"));
        row.appendChild(el("span"));
      } else {
        if (opts.href) {
          var a = el("a", null, value);
          a.href = opts.href;
          a.target = "_blank";
          a.rel = "noopener";
          cell.appendChild(a);
        } else {
          cell.textContent = value;
        }
        var btn = el("button", "copy", "コピー");
        btn.addEventListener("click", function () {
          copyText(value, btn);
        });
        row.appendChild(btn);
      }
      rows.appendChild(row);
      return cell;
    }

    addRow("座標", info.coordText, { mono: true, noneText: "URLから取得できません" });
    if (info.address) addRow("住所", info.address);
    addRow("Place ID", info.placeId, {
      mono: true,
      noneText: "なし（住所・ピン等）",
    });
    addRow("CID", info.cid, { mono: true, noneText: "なし" });
    if (info.ftid) addRow("Feature ID", info.ftid, { mono: true });
    addRow("GoogleマップURL", info.gmapsUrl, { href: info.gmapsUrl, mono: true });
    addRow("Plus Code（フル）", info.plusFull, { mono: true });
    addRow("Plus Code（ローカル）", info.plusLocalDisplay, {
      mono: true,
      noneText: "地名不明のため単体では解決不可（フルコードを使用）",
    });
    addRow("MAPCODE", info.mapcode, {
      mono: true,
      noneText: "算出できません（日本国外等）",
    });

    if (info.lat !== null && info.lon !== null) {
      var goRow = el("div", "row");
      var goMain = el("div");
      goMain.appendChild(el("div", "label", "go.usuiensan.dev"));
      goValueCell = el("div", "value mono");
      goMain.appendChild(goValueCell);
      goRow.appendChild(goMain);
      goCopyBtn = el("button", "copy", "コピー");
      goRow.appendChild(goCopyBtn);
      rows.appendChild(goRow);
      updateGoRow();
    }

    app.appendChild(rows);

    var notes = [];
    if (info.coordSource === "centre") {
      notes.push(
        info.kind === "search"
          ? "検索結果一覧のため、地図中心の値です。場所をクリックしてから開き直すと、その地点の値になります。"
          : "場所が選択されていないため、地図中心の値です。場所やピンをクリックしてから開き直すと、その地点の値になります。"
      );
    }
    if (opts.domReadFailed) {
      notes.push(
        "ページ表示（住所・プラスコード行）は読み取れなかったため、URLからの値だけです。"
      );
    }
    if (opts.localityLookupFailed) {
      notes.push(
        "地名を逆引き（OpenStreetMap）できなかったため、ローカルコードは出せません。フルコードを使ってください。"
      );
    }
    if (
      info.domPlusCode &&
      info.plusLocal &&
      info.domPlusCode.code !== info.plusLocal &&
      info.domPlusCode.code !== info.plusFull
    ) {
      notes.push(
        "Google表示のPlus Code（" +
          info.domPlusCode.code +
          "）とURL座標からの計算が一致しません。ピンの位置がURL座標とずれている可能性があります。"
      );
    }
    notes.forEach(function (note) {
      app.appendChild(el("div", "note", note));
    });

    var foot = el("div", "foot");
    var copyAll = el("button", "copyall", "全部コピー");
    copyAll.addEventListener("click", function () {
      copyText(core.buildCopyAll(info, goName || info.defaultGoName), copyAll);
    });
    foot.appendChild(copyAll);
    app.appendChild(foot);
  }

  // Reverse-geocode the coordinates to a locality name via
  // OpenStreetMap Nominatim. Only called when the page itself gave no
  // locality (search list / map centre). The returned place's centre
  // must be within 40 km: a compound code repeats every ~1 degree, so
  // a farther locality could resolve to the wrong cell.
  async function fetchLocality(info) {
    var controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller
      ? setTimeout(function () {
          controller.abort();
        }, 4000)
      : null;
    try {
      var url =
        "https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=" +
        encodeURIComponent(info.lat) +
        "&lon=" +
        encodeURIComponent(info.lon) +
        "&zoom=12&accept-language=ja";
      var res = await fetch(url, {
        signal: controller ? controller.signal : undefined,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return null;
      var data = await res.json();
      var locality = core.formatLocalityFromNominatim(data && data.address);
      if (!locality) return null;
      var rLat = Number(data.lat);
      var rLon = Number(data.lon);
      if (Number.isFinite(rLat) && Number.isFinite(rLon)) {
        var dLatKm = (rLat - info.lat) * 111;
        var dLonKm =
          (rLon - info.lon) * 111 * Math.cos((info.lat * Math.PI) / 180);
        if (Math.hypot(dLatKm, dLonKm) > 40) return null;
      }
      return locality;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function isMapsUrl(urlString) {
    var url;
    try {
      url = new URL(urlString);
    } catch (e) {
      return false;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    var host = url.hostname;
    if (/^maps\.google\.[a-z.]+$/.test(host)) return true;
    if (/^(www\.)?google\.[a-z.]+$/.test(host)) {
      return url.pathname === "/maps" || url.pathname.indexOf("/maps/") === 0;
    }
    return false;
  }

  async function main() {
    if (!core) {
      showMessage("初期化に失敗しました。拡張機能を再読み込みしてください。");
      return;
    }
    var tabs;
    try {
      tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    } catch (e) {
      showMessage("現在のタブを取得できませんでした。");
      return;
    }
    var tab = tabs && tabs[0];
    if (!tab || !tab.url) {
      showMessage("現在のタブのURLを取得できませんでした。");
      return;
    }
    if (!isMapsUrl(tab.url)) {
      showMessage(
        "Googleマップのタブで、場所をクリックしてからこのアイコンを押してください。"
      );
      return;
    }

    var dom = {};
    var domReadFailed = false;
    try {
      var results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: readPageDom,
      });
      if (results && results[0] && results[0].result) {
        dom = results[0].result;
      } else {
        domReadFailed = true;
      }
    } catch (e) {
      // URL-only fallback; the place data in the URL still works.
      domReadFailed = true;
    }

    var info = core.buildInfo(tab.url, dom);
    var localityLookupFailed = false;
    if (!info.plusLocalDisplay && info.lat !== null && info.lon !== null) {
      try {
        var locality = await fetchLocality(info);
        if (locality) {
          core.withLocality(info, locality);
        } else {
          localityLookupFailed = true;
        }
      } catch (e) {
        localityLookupFailed = true;
      }
    }
    render(info, {
      domReadFailed: domReadFailed,
      localityLookupFailed: localityLookupFailed,
    });
  }

  main();
})();
