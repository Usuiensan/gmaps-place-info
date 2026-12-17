// Content script: shows a panel in Google Maps' left-hand panel area
// with the clicked place's Place ID, CID, Google Maps URL, Plus Code
// (full + local with locality), DENSO MAPCODE and a go.usuiensan.dev
// link, each copyable.
//
// The panel lives in a shadow root so Google Maps' CSS cannot leak in
// (or ours out). Place data comes from the URL (see lib/core.js) plus
// three DOM strings: the panel heading, the plus-code row
// ([data-item-id="oloc"]) and the address row. URL polling + a mutation
// observer keep it in sync with Maps' SPA navigation.
(function () {
  "use strict";
  if (window.__gmapsPlaceInfoPanel) return;
  window.__gmapsPlaceInfoPanel = true;

  var core = window.GmapsPlaceInfoCore;
  if (!core) return;

  var host = document.createElement("div");
  host.id = "gmaps-place-info-host";
  host.style.display = "block";
  host.style.flex = "none";
  host.style.width = "100%";
  var shadow = host.attachShadow({ mode: "open" });
  (document.documentElement || document.body).appendChild(host);

  var state = {
    collapsed: false,
    docked: false, // inside the left panel's scroll area
    info: null,
    identity: null,
    goName: "",
    goNameEditedFor: null,
    signature: "",
    latchedPin: null, // {lat, lon, name, centre} from click card / menu
    lastPinScan: 0,
    lastPinFound: null,
    lastLeafScan: 0,
    lastLeafFound: { plusCodeText: null, address: null },
  };

  var style = document.createElement("style");
  style.textContent = [
    ":host { all: initial; }",
    "* { box-sizing: border-box; font-family: system-ui, 'Segoe UI', 'Hiragino Kaku Gothic ProN', Meiryo, sans-serif; }",
    ".panel { background: #fff; color: #1f1f1f; font-size: 13px;",
    "  border-bottom: 1px solid rgba(128,128,128,.35); }",
    ".panel.floating { position: fixed; top: 76px; left: 16px; width: 392px;",
    "  max-width: calc(100vw - 24px); max-height: calc(100vh - 96px); overflow-y: auto;",
    "  z-index: 2147483646; border-radius: 12px; border-bottom: 0;",
    "  box-shadow: 0 4px 24px rgba(0,0,0,.28), 0 1px 4px rgba(0,0,0,.2); }",
    ".pill { display: block; margin: 10px 12px; border: 0; cursor: pointer;",
    "  background: #e8f0fe; color: #174ea6; border-radius: 999px; padding: 8px 14px;",
    "  font-size: 13px; font-weight: 600; }",
    ".pill.floating { position: fixed; top: 76px; left: 16px; z-index: 2147483646; margin: 0;",
    "  background: #fff; color: #1f1f1f; box-shadow: 0 2px 12px rgba(0,0,0,.28); }",
    ".head { display: flex; align-items: center; gap: 8px; padding: 10px 12px 8px; user-select: none; }",
    ".head .title { font-weight: 700; font-size: 14px; }",
    ".badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #e8f0fe; color: #174ea6; }",
    ".badge.warn { background: #fef7e0; color: #7a5c00; }",
    ".head .spacer { flex: 1; }",
    ".iconbtn { border: 0; background: transparent; cursor: pointer; font-size: 15px; line-height: 1;",
    "  padding: 4px 6px; border-radius: 6px; color: inherit; }",
    ".iconbtn:hover { background: rgba(128,128,128,.18); }",
    ".rows { padding: 0 12px 6px; }",
    ".row { display: grid; grid-template-columns: 104px 1fr auto; gap: 8px; align-items: start;",
    "  padding: 6px 0; border-top: 1px solid rgba(128,128,128,.22); }",
    ".row .label { color: #5f6368; font-size: 12px; padding-top: 2px; }",
    ".row .value { word-break: break-all; line-height: 1.45; }",
    ".row .value.mono { font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; }",
    ".row .value a { color: #0b57d0; text-decoration: none; }",
    ".row .value a:hover { text-decoration: underline; }",
    ".row .none { color: #9aa0a6; }",
    ".copy { border: 1px solid rgba(128,128,128,.45); background: transparent; color: inherit;",
    "  border-radius: 6px; padding: 3px 9px; font-size: 12px; cursor: pointer; white-space: nowrap; }",
    ".copy:hover { background: rgba(128,128,128,.14); }",
    ".copy.done { border-color: #188038; color: #188038; }",
    "input.name { width: 100%; font-size: 13px; padding: 5px 8px; border-radius: 6px;",
    "  border: 1px solid rgba(128,128,128,.55); background: transparent; color: inherit; }",
    ".note { padding: 4px 12px 8px; color: #7a5c00; font-size: 12px; line-height: 1.5; }",
    ".foot { padding: 8px 12px 12px; }",
    ".copyall { width: 100%; border: 0; border-radius: 8px; padding: 9px; cursor: pointer;",
    "  background: #0b57d0; color: #fff; font-size: 13px; font-weight: 600; }",
    ".copyall.done { background: #188038; }",
    "@media (prefers-color-scheme: dark) {",
    "  .panel, .pill { background: #2b2b2b; color: #e8eaed; }",
    "  .row .label { color: #9aa0a6; }",
    "  .badge { background: #303a4d; color: #a8c7fa; }",
    "  .badge.warn { background: #4d3f10; color: #fdd663; }",
    "  .note { color: #fdd663; }",
    "  .row .value a { color: #a8c7fa; }",
    "}",
  ].join("\n");
  shadow.appendChild(style);
  var root = document.createElement("div");
  shadow.appendChild(root);

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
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
    shadow.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch (e) {
      /* clipboard unavailable */
    }
    ta.remove();
  }

  function savePrefs() {
    try {
      chrome.storage.local.set({
        gmapsPlaceInfoCollapsed: state.collapsed,
      });
    } catch (e) {
      /* storage unavailable */
    }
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

  function render() {
    var info = state.info;
    root.textContent = "";
    if (!info || info.lat === null) {
      var pill0 = el(
        "button",
        "pill" + (state.docked ? "" : " floating"),
        "地点情報"
      );
      pill0.title = "場所をクリックすると情報が表示されます";
      root.appendChild(pill0);
      return;
    }
    if (state.collapsed) {
      var pill = el(
        "button",
        "pill" + (state.docked ? "" : " floating"),
        "地点情報"
      );
      pill.title = "地点情報パネルを開く";
      pill.addEventListener("click", function () {
        state.collapsed = false;
        savePrefs();
        render();
      });
      root.appendChild(pill);
      return;
    }

    var panel = el("div", "panel" + (state.docked ? "" : " floating"));

    var head = el("div", "head");
    head.appendChild(el("span", "title", "地点情報"));
    var badge = statusBadge(info);
    head.appendChild(el("span", "badge" + (badge[1] ? " warn" : ""), badge[0]));
    head.appendChild(el("span", "spacer"));
    var minBtn = el("button", "iconbtn", "－");
    minBtn.title = "最小化（拡張機能アイコンでも開閉できます）";
    minBtn.addEventListener("click", function () {
      state.collapsed = true;
      savePrefs();
      render();
    });
    head.appendChild(minBtn);
    panel.appendChild(head);

    var rows = el("div", "rows");

    // Editable name used for the go.usuiensan.dev link.
    var nameRow = el("div", "row");
    nameRow.appendChild(el("div", "label", "名称"));
    var nameInput = el("input", "name");
    nameInput.value = state.goName;
    nameInput.placeholder = "goリンクに使う名称";
    nameInput.addEventListener("input", function () {
      state.goName = nameInput.value;
      state.goNameEditedFor = state.identity;
      updateGoRow();
    });
    nameRow.appendChild(nameInput);
    nameRow.appendChild(el("span"));
    rows.appendChild(nameRow);

    var goValueCell = null;
    var goCopyBtn = null;
    function currentGoUrl() {
      return core.buildGoUrl(state.goName || info.defaultGoName, info.lat, info.lon);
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
      row.appendChild(el("div", "label", label));
      var cell = el("div", "value" + (opts.mono ? " mono" : ""));
      if (value === null || value === undefined || value === "") {
        cell.appendChild(el("span", "none", opts.noneText || "なし"));
        row.appendChild(cell);
        row.appendChild(el("span"));
      } else if (opts.href) {
        var a = el("a", null, value);
        a.href = opts.href;
        a.target = "_blank";
        a.rel = "noopener";
        cell.appendChild(a);
        row.appendChild(cell);
        var btn = el("button", "copy", "コピー");
        btn.addEventListener("click", function () {
          copyText(value, btn);
        });
        row.appendChild(btn);
      } else {
        cell.textContent = value;
        row.appendChild(cell);
        var btn2 = el("button", "copy", "コピー");
        btn2.addEventListener("click", function () {
          copyText(value, btn2);
        });
        row.appendChild(btn2);
      }
      rows.appendChild(row);
      return cell;
    }

    addRow("座標", info.coordText, { mono: true });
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

    // go.usuiensan.dev row (value updates as the name is edited).
    var goRow = el("div", "row");
    goRow.appendChild(el("div", "label", "go.usuiensan.dev"));
    goValueCell = el("div", "value mono");
    goRow.appendChild(goValueCell);
    goCopyBtn = el("button", "copy", "コピー");
    goRow.appendChild(goCopyBtn);
    rows.appendChild(goRow);
    updateGoRow();

    panel.appendChild(rows);

    var notes = [];
    if (info.coordSource === "centre") {
      notes.push(
        "場所が選択されていないため、地図中心の値です。場所やピンをクリックするとその地点に切り替わります。"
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
      panel.appendChild(el("div", "note", note));
    });

    var foot = el("div", "foot");
    var copyAll = el("button", "copyall", "全部コピー");
    copyAll.addEventListener("click", function () {
      copyText(core.buildCopyAll(info, state.goName || info.defaultGoName), copyAll);
    });
    foot.appendChild(copyAll);
    panel.appendChild(foot);

    root.appendChild(panel);
  }


  function readDom() {
    var name = null;
    var headings = document.querySelectorAll("h1");
    for (var i = 0; i < headings.length; i++) {
      var text = (headings[i].textContent || "").trim();
      // offsetParent is unreliable inside Maps' fixed-position panel;
      // client rects are the dependable visibility signal.
      if (text && headings[i].getClientRects().length > 0) {
        name = text;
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
    if (!plusCodeText || !address) {
      if (Date.now() - state.lastLeafScan < 800) {
        plusCodeText = plusCodeText || state.lastLeafFound.plusCodeText;
        address = address || state.lastLeafFound.address;
        return { name: name, plusCodeText: plusCodeText, address: address || null };
      }
      state.lastLeafScan = Date.now();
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
      state.lastLeafFound = { plusCodeText: plusCodeText, address: address };
    }
    return { name: name, plusCodeText: plusCodeText, address: address || null };
  }

  // Clicking an empty point does not change the URL; Google shows a
  // bottom card with an address heading and a bare "lat, lon" text.
  // The right-click menu likewise starts with a bare coordinate item.
  // Find that leaf element and, for the card, its address heading.
  function findPinCoords() {
    var now = Date.now();
    if (now - state.lastPinScan < 800) return state.lastPinFound;
    state.lastPinScan = now;
    var coordRe = /^(-?\d{1,2}\.\d{4,}),\s*(-?\d{2,3}\.\d{4,})$/;
    var leaves = document.querySelectorAll("div, span, button, a");
    var matches = [];
    for (var i = 0; i < leaves.length && matches.length < 20; i++) {
      var node = leaves[i];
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
      var name = null;
      var isMenu = false;
      var ancestor = match.node;
      for (var depth = 0; depth < 8 && ancestor; depth++) {
        ancestor = ancestor.parentElement;
        if (!ancestor) break;
        var ancestorText = ancestor.textContent || "";
        if (ancestorText.length > 4000) break;
        if (
          ancestorText.indexOf("ここからのルート") !== -1 &&
          ancestorText.indexOf("ここへのルート") !== -1
        ) {
          isMenu = true;
          break;
        }
        if (!name) {
          // The card heading is its own element; take its exact text
          // rather than regexing concatenated ancestor text (which
          // would swallow the coordinate text that follows it).
          var leaves2 = ancestor.querySelectorAll("div, span, h1, h2");
          for (var j = 0; j < leaves2.length; j++) {
            var leafText = (leaves2[j].textContent || "").trim();
            if (
              leafText.indexOf("〒") === 0 &&
              leafText.length < 80 &&
              (!name || leafText.length < name.length)
            ) {
              name = leafText;
            }
          }
          if (!name && ancestorText.length < 600) {
            var heading = ancestor.querySelector("h1, h2");
            var headingText = heading
              ? (heading.textContent || "").trim()
              : "";
            if (headingText && !coordRe.test(headingText)) {
              name = headingText;
            }
          }
        }
        if (name) break;
      }
      var score = (name ? 2 : 0) + (isMenu ? 1 : 0);
      if (!best || score > best.score) {
        best = {
          lat: match.lat,
          lon: match.lon,
          name: isMenu ? null : name,
          score: score,
        };
      }
    });
    state.lastPinFound = best
      ? { lat: best.lat, lon: best.lon, name: best.name }
      : null;
    return state.lastPinFound;
  }

  function findPanelContainer() {
    var headings = document.querySelectorAll("h1");
    for (var i = 0; i < headings.length; i++) {
      if (headings[i].getClientRects().length === 0) continue;
      var node = headings[i].parentElement;
      while (node && node !== document.body) {
        var rect = node.getBoundingClientRect();
        var overflowY = window.getComputedStyle(node).overflowY;
        if (
          rect.left < 140 &&
          rect.width >= 280 &&
          rect.width <= 580 &&
          rect.height > 300 &&
          (overflowY === "auto" || overflowY === "scroll")
        ) {
          return node;
        }
        node = node.parentElement;
      }
    }
    return null;
  }

  function placeHost() {
    var container = findPanelContainer();
    if (container) {
      if (host.parentElement !== container) {
        container.insertBefore(host, container.firstElementChild);
      }
      state.docked = true;
    } else {
      if (host.parentElement !== document.documentElement) {
        document.documentElement.appendChild(host);
      }
      state.docked = false;
    }
  }

  function refresh() {
    placeHost();
    var dom = readDom();
    var parsed = core.parseMapsUrl(location.href);
    if (
      !parsed.ftid &&
      (parsed.coordSource === "centre" || parsed.coordSource === null)
    ) {
      var pin = findPinCoords();
      if (pin) {
        state.latchedPin = {
          lat: pin.lat,
          lon: pin.lon,
          name: pin.name,
          centre: parsed.centre,
        };
      } else if (state.latchedPin) {
        // Keep the last clicked point (e.g. after the right-click menu
        // closes) until a place is opened or the map moves away.
        var c = parsed.centre;
        var lc = state.latchedPin.centre;
        if (
          !c ||
          !lc ||
          Math.abs(c.lat - lc.lat) > 0.003 ||
          Math.abs(c.lon - lc.lon) > 0.003
        ) {
          state.latchedPin = null;
        }
      }
      dom.pinCoords = state.latchedPin;
    } else {
      state.latchedPin = null;
    }
    var info = core.buildInfo(location.href, dom);
    var identity =
      info.ftid || (info.coordText ? info.coordSource + ":" + info.coordText : info.name);
    var signature = JSON.stringify([
      location.href,
      dom.name,
      dom.plusCodeText,
      dom.address,
      dom.pinCoords
        ? dom.pinCoords.lat + "," + dom.pinCoords.lon + "," + dom.pinCoords.name
        : null,
      state.collapsed,
      state.docked,
    ]);
    if (signature === state.signature && identity === state.identity) return;
    // Do not clobber the name input while the user is typing in it for
    // the same place; leave the signature stale so the next refresh
    // after they finish re-renders with any DOM updates.
    var active = shadow.activeElement;
    if (
      identity === state.identity &&
      active &&
      active.classList &&
      active.classList.contains("name")
    ) {
      state.info = info;
      return;
    }
    state.signature = signature;
    state.info = info;
    if (identity !== state.identity) {
      state.identity = identity;
      if (state.goNameEditedFor !== identity) {
        state.goName = info.defaultGoName || "";
      }
    } else if (state.goNameEditedFor !== identity) {
      // Name may arrive after the URL (panel loads asynchronously).
      state.goName = info.defaultGoName || state.goName;
    }
    render();
  }

  try {
    chrome.storage.local.get(["gmapsPlaceInfoCollapsed"], function (items) {
      if (items) {
        state.collapsed = !!items.gmapsPlaceInfoCollapsed;
      }
      state.signature = "";
      refresh();
    });
  } catch (e) {
    refresh();
  }

  try {
    chrome.runtime.onMessage.addListener(function (message) {
      if (message && message.type === "gmaps-place-info-toggle") {
        state.collapsed = !state.collapsed;
        savePrefs();
        state.signature = "";
        refresh();
      }
    });
  } catch (e) {
    /* not running as an extension (test harness) */
  }

  // Maps is an SPA: poll the URL, and watch the DOM for the place panel
  // (heading / plus-code row) catching up after a click.
  setInterval(refresh, 400);
  var debounce = null;
  var observer = new MutationObserver(function () {
    if (debounce) return;
    debounce = setTimeout(function () {
      debounce = null;
      refresh();
    }, 250);
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  refresh();
})();
