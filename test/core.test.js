import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const core = require("../extension/lib/core.js");

// Known pair from a published write-up of the FTID <-> Place ID packing,
// independently reproduced here: decoding the Place ID yields the FTID.
test("FTID -> Place ID / CID known values", () => {
  const ftid = "0x4870bdb5f4979a6f:0x5cc54664d2153657";
  assert.equal(core.ftidToPlaceId(ftid), "ChIJb5qX9LW9cEgRVzYV0mRGxVw");
  assert.equal(core.cidFromFtid(ftid), "6684826620736648791");
  // Google Sydney, a widely published Place ID, decodes to this FTID.
  assert.equal(
    core.ftidToPlaceId("0x6b12ae37b47f5b37:0x8eaddfcd1b32ca52"),
    "ChIJN1t_tDeuEmsRUsoyG83frY4"
  );
  assert.equal(core.ftidToPlaceId("0x0:0x1234"), null);
});

const TOKYO_STATION_URL =
  "https://www.google.com/maps/place/%E6%9D%B1%E4%BA%AC%E9%A7%85/@35.681236,139.767125,17z/data=!3m1!4b1!4m6!3m5!1s0x60188bfbd89f700b:0x277c49ba34ed38!8m2!3d35.681236!4d139.767125!16zL20vMDdkZms?entry=ttu";

test("place page URL: name, coords, IDs, codes, links", () => {
  const info = core.buildInfo(TOKYO_STATION_URL, {
    name: "東京駅",
    plusCodeText: "プラスコード: MQJ8+FR 千代田区、東京都",
    address: "〒100-0005 東京都千代田区丸の内１丁目",
  });
  assert.equal(info.kind, "place");
  assert.equal(info.coordSource, "place");
  assert.equal(info.name, "東京駅");
  assert.equal(info.coordText, "35.681236, 139.767125");
  assert.equal(info.ftid, "0x60188bfbd89f700b:0x277c49ba34ed38");
  assert.equal(info.cid, "11114180190203192");
  assert.equal(info.placeId, "ChIJC3Cf2PuLGGAROO00ukl8JwA");
  assert.equal(info.cidUrl, "https://maps.google.com/?cid=11114180190203192");
  assert.equal(info.gmapsUrl, info.cidUrl);
  assert.match(info.placeIdUrl, /query_place_id=ChIJC3Cf2PuLGGAROO00ukl8JwA/);
  assert.equal(info.plusFull, "8Q7XMQJ8+FR");
  assert.equal(info.plusLocal, "MQJ8+FR");
  assert.equal(info.plusLocality, "千代田区、東京都");
  assert.equal(info.mapcode, "647 313*27");
  assert.equal(
    core.buildGoUrl(info.defaultGoName, info.lat, info.lon),
    "https://go.usuiensan.dev/movilink?name=東京駅&to=35.681236,139.767125,東京駅"
  );
});

test("viewport centre in data= is not mistaken for the place", () => {
  // Real Maps URLs embed !1m3!1d<dist>!2d<centre lon>!3d<centre lat>.
  const url =
    "https://www.google.com/maps/place/%E6%B1%A0%E8%A2%8B%E9%A7%85/@35.7305,139.709,17z/data=!3m1!4b1!4m6!3m5!1s0x60188d6f61e2a1c1:0x1111111111111111!8m2!3d35.7295!4d139.7109!16zL20vMDFjM2o1?entry=ttu";
  const parsed = core.parseMapsUrl(url);
  assert.equal(parsed.lat, 35.7295);
  assert.equal(parsed.lon, 139.7109);
  assert.equal(parsed.centre.lat, 35.7305);
});

test("dropped pin / address: coords and codes, no invented IDs", () => {
  const url =
    "https://www.google.com/maps/place/35%C2%B040'52.4%22N+139%C2%B046'01.7%22E/@35.681236,139.767125,17z/data=!3m1!4b1!4m4!3m3!8m2!3d35.681236!4d139.767125?entry=ttu";
  const info = core.buildInfo(url, { plusCodeText: "MQJ8+FR 千代田区、東京都" });
  assert.equal(info.coordSource, "pin");
  assert.equal(info.placeId, null);
  assert.equal(info.cid, null);
  assert.equal(info.plusFull, "8Q7XMQJ8+FR");
  assert.equal(info.mapcode, "647 313*27");
  assert.equal(info.gmapsUrl, "https://www.google.com/maps/place/35.681236,139.767125");
  assert.equal(info.defaultGoName, "MQJ8+FR 千代田区、東京都");
});

test("search list: centre only, labelled as such, no place name", () => {
  const url =
    "https://www.google.com/maps/search/%E3%83%A9%E3%83%BC%E3%83%A1%E3%83%B3/@35.681236,139.767125,15z/data=!3m1!4b1?entry=ttu";
  const info = core.buildInfo(url, { name: "ラーメン" });
  assert.equal(info.kind, "search");
  assert.equal(info.coordSource, "centre");
  assert.equal(info.name, null);
  assert.equal(info.coordText, "35.681236, 139.767125");
});

test("directions: destination group wins", () => {
  const url =
    "https://www.google.com/maps/dir/%E6%96%B0%E5%AE%BF%E9%A7%85/%E6%9D%B1%E4%BA%AC%E9%A7%85/@35.69,139.73,13z/data=!3m1!4b1!4m13!4m12!1m5!1m1!1s0x60188cd4b71a37a1:0x2222222222222222!2m2!1d139.7006!2d35.6896!1m5!1m1!1s0x60188bfbd89f700b:0x277c49ba34ed38!2m2!1d139.767125!2d35.681236!3e0?entry=ttu";
  const info = core.buildInfo(url, {});
  assert.equal(info.kind, "directions");
  assert.equal(info.name, "東京駅");
  assert.equal(info.coordText, "35.681236, 139.767125");
  assert.equal(info.cid, "11114180190203192");
});

test("cid / ftid / query_place_id parameter forms", () => {
  const byCid = core.buildInfo("https://maps.google.com/?cid=11114180190203192", {});
  assert.equal(byCid.cid, "11114180190203192");
  assert.equal(byCid.placeId, null); // cannot derive without the other half

  const byFtid = core.buildInfo(
    "https://www.google.com/maps?ftid=0x60188bfbd89f700b:0x277c49ba34ed38",
    {}
  );
  assert.equal(byFtid.placeId, "ChIJC3Cf2PuLGGAROO00ukl8JwA");

  const byPid = core.buildInfo(
    "https://www.google.com/maps/search/?api=1&query=%E6%9D%B1%E4%BA%AC%E9%A7%85&query_place_id=ChIJC3Cf2PuLGGAROO00ukl8JwA",
    {}
  );
  assert.equal(byPid.placeId, "ChIJC3Cf2PuLGGAROO00ukl8JwA");
});

test("plus code local form drops exactly four characters", () => {
  // 横浜駅東口喫煙所, verified against Google Maps in the itinerary work.
  const info = core.buildInfo(
    "https://www.google.com/maps/place/x/@35.464849,139.623076,19z/data=!4m4!3m3!8m2!3d35.464849!4d139.623076",
    {}
  );
  assert.equal(info.plusFull, "8Q7XFJ7F+W6");
  assert.equal(info.plusLocal, "FJ7F+W6");
  assert.equal(info.mapcode, "8 765 334*37");
});

test("outside Japan: MAPCODE is null, everything else still works", () => {
  const info = core.buildInfo(
    "https://www.google.com/maps/place/Denver/@39.7392,-104.9903,12z/data=!4m4!3m3!8m2!3d39.7392!4d-104.9903",
    {}
  );
  assert.equal(info.mapcode, null);
  assert.match(info.plusFull, /^[23456789CFGHJMPQRVWX]{8}\+[23456789CFGHJMPQRVWX]{2}$/);
  assert.match(core.buildCopyAll(info), /MAPCODE: 算出できません/);
});

test("go URL escapes only query-breaking characters, keeps Japanese", () => {
  assert.equal(
    core.buildGoUrl("A&B=C 駐車場", 35.1, 135.7),
    "https://go.usuiensan.dev/movilink?name=A＆B＝C%20駐車場&to=35.1,135.7,A＆B＝C%20駐車場"
  );
  // The generated URL must parse back to the same name/coords server-side.
  const url = new URL(core.buildGoUrl("羽田空港P1駐車場", 35.548681, 139.786362));
  assert.equal(url.searchParams.get("name"), "羽田空港P1駐車場");
  assert.equal(url.searchParams.get("to"), "35.548681,139.786362,羽田空港P1駐車場");
});

test("copy-all block", () => {
  const info = core.buildInfo(TOKYO_STATION_URL, {
    name: "東京駅",
    plusCodeText: "MQJ8+FR 千代田区、東京都",
  });
  const text = core.buildCopyAll(info);
  assert.match(text, /^東京駅\n座標: 35\.681236, 139\.767125\n/);
  assert.match(text, /Place ID: ChIJC3Cf2PuLGGAROO00ukl8JwA/);
  assert.match(text, /CID: 11114180190203192/);
  assert.match(text, /Plus Code: 8Q7XMQJ8\+FR/);
  assert.match(text, /ローカルコード: MQJ8\+FR 千代田区、東京都/);
  assert.match(text, /MAPCODE: 647 313\*27/);
  assert.match(text, /go\.usuiensan\.dev: https:\/\/go\.usuiensan\.dev\/movilink\?name=東京駅&to=/);
});

// URLs and displayed values captured from the live Google Maps UI
// (Japanese, 2026-12-17). Plus Code local forms match Google's panel.
test("live Maps URLs: place, POI, address, directions, search list", () => {
  const tokyo = core.buildInfo(
    "https://www.google.com/maps/place/%E6%9D%B1%E4%BA%AC%E9%A7%85/@35.6811441,139.7644865,17z/data=!4m10!1m2!2m1!1z5p2x5Lqs6aeF!3m6!1s0x60188bfbd89f700b:0x277c49ba34ed38!8m2!3d35.6812996!4d139.7670658!15sCgnmnbHkuqzpp4WSAQ90cmFuc2l0X3N0YXRpb27gAQA!16zL20vMDFfdnY3?entry=ttu",
    { name: "東京駅", plusCodeText: "MQJ8+GR 千代田区、東京都" }
  );
  assert.equal(tokyo.coordText, "35.6812996, 139.7670658"); // not the @ centre
  assert.equal(tokyo.plusFull, "8Q7XMQJ8+GR");
  assert.equal(tokyo.plusLocal, "MQJ8+GR"); // as Google displays it
  assert.equal(tokyo.cid, "11114180190203192");

  const ikebukuro = core.buildInfo(
    "https://www.google.com/maps/place/%E6%B1%A0%E8%A2%8B%E9%A7%85/@35.7295071,139.7083252,17z/data=!3m1!4b1!4m6!3m5!1s0x60188d5d4043e0dd:0x213775d25d2b034d!8m2!3d35.7295028!4d139.7109001!16zL20vMDIya3Zi?entry=ttu",
    { name: "池袋駅", plusCodeText: "PPH6+R9 豊島区、東京都" }
  );
  assert.equal(ikebukuro.plusLocal, "PPH6+R9");
  assert.equal(ikebukuro.mapcode, "820 140*13");

  // Address panel: no plus-code row in Google's UI, locality is derived.
  const yaesu = core.buildInfo(
    "https://www.google.com/maps/place/%E3%80%92104-0028+%E6%9D%B1%E4%BA%AC%E9%83%BD%E4%B8%AD%E5%A4%AE%E5%8C%BA%E5%85%AB%E9%87%8D%E6%B4%B2%EF%BC%92%E4%B8%81%E7%9B%AE%EF%BC%95/@35.6780593,139.7635668,17z/data=!3m1!4b1!4m9!1m2!2m1!1z5p2x5Lqs6aeF!3m5!1s0x60188bfcb1fb8993:0x93a5b43134534de4!8m2!3d35.6782959!4d139.7678437!16s%2Fg%2F11b8txmyj1?entry=ttu",
    {}
  );
  assert.equal(yaesu.plusLocal, "MQH9+84");
  assert.equal(yaesu.plusLocality, "中央区、東京都");
  assert.ok(yaesu.placeId); // address places do carry a Feature ID

  const dir = core.buildInfo(
    "https://www.google.com/maps/dir/%E6%9D%B1%E4%BA%AC%E9%A7%85%E3%80%81%E3%80%92100-0005+%E6%9D%B1%E4%BA%AC%E9%83%BD%E5%8D%83%E4%BB%A3%E7%94%B0%E5%8C%BA%E4%B8%B8%E3%81%AE%E5%86%85%EF%BC%91%E4%B8%81%E7%9B%AE/%E6%B1%A0%E8%A2%8B%E9%A7%85%E3%80%81%E3%80%92171-0022+%E6%9D%B1%E4%BA%AC%E9%83%BD%E8%B1%8A%E5%B3%B6%E5%8C%BA%E5%8D%97%E6%B1%A0%E8%A2%8B%EF%BC%91%E4%B8%81%E7%9B%AE/@35.7072568,139.718379,14z/data=!3m1!4b1!4m14!4m13!1m5!1m1!1s0x60188bfbee1467bb:0x410f8b6e7e3ee34f!2m2!1d139.767057!2d35.68098!1m5!1m1!1s0x60188d5d4043e0dd:0x213775d25d2b034d!2m2!1d139.7109001!2d35.7295028!3e0?entry=ttu",
    {}
  );
  assert.equal(dir.name, "池袋駅"); // address suffix stripped
  assert.equal(dir.coordText, "35.7295028, 139.7109001");
});

test("empty-point click card coordinates override the map centre", () => {
  // Live behaviour: clicking empty ground leaves the search URL
  // unchanged and shows a bottom card with the clicked coordinates.
  const info = core.buildInfo(
    "https://www.google.com/maps/search/%E6%9D%B1%E4%BA%AC%E9%A7%85/@35.6811441,139.7644865,17z?entry=ttu",
    {
      pinCoords: {
        lat: 35.677872,
        lon: 139.768553,
        name: "〒104-0028 東京都中央区八重洲２丁目５",
      },
    }
  );
  assert.equal(info.coordSource, "pin");
  assert.equal(info.coordText, "35.677872, 139.768553");
  assert.equal(info.plusLocality, "中央区、東京都");
  assert.equal(info.placeId, null);
});

test("locality parsing from Japanese addresses", () => {
  assert.equal(
    core.parseLocalityFromAddress("〒100-0005 東京都千代田区丸の内１丁目"),
    "千代田区、東京都"
  );
  assert.equal(
    core.parseLocalityFromAddress("神奈川県横浜市西区みなとみらい"),
    "横浜市、神奈川県"
  );
  assert.equal(core.parseLocalityFromAddress("Denver, CO"), null);
});

test("local code is never presented without its locality", () => {
  // Right-click pin: coordinates only, no address or plus-code row.
  const info = core.buildInfo(
    "https://www.google.com/maps/search/x/@35.7295,139.7109,17z/data=!3m1!4b1",
    { pinCoords: { lat: 35.7295, lon: 139.7109, name: null } }
  );
  assert.equal(info.plusLocal, "PPH6+R9");
  assert.equal(info.plusLocality, null);
  assert.equal(info.plusLocalDisplay, null); // bare local code is unresolvable
  assert.equal(info.defaultGoName, info.plusFull);
  assert.doesNotMatch(core.buildCopyAll(info), /ローカルコード/);
  assert.match(core.buildCopyAll(info), /Plus Code: 8Q7XPPH6\+R9/);
});

// The popup-only design is a hard requirement: the extension must never
// inject anything into the Google Maps page (the old in-page panel broke
// the search-results layout). Guard the manifest against regressions.
import { readFileSync, existsSync } from "node:fs";

test("manifest: popup only, no content script, no background, no host access", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8")
  );
  assert.equal(manifest.action.default_popup, "popup.html");
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.background, undefined);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual([...manifest.permissions].sort(), ["activeTab", "scripting"]);
  for (const f of ["popup.html", "popup.css", "popup.js"]) {
    assert.ok(existsSync(new URL(`../extension/${f}`, import.meta.url)), f);
  }
  for (const f of ["content.js", "background.js"]) {
    assert.ok(!existsSync(new URL(`../extension/${f}`, import.meta.url)), f);
  }
});

test("popup page-read function is read-only (no DOM mutation calls)", () => {
  const src = readFileSync(
    new URL("../extension/popup.js", import.meta.url),
    "utf8"
  );
  const start = src.indexOf("function readPageDom()");
  const end = src.indexOf("function el(", start);
  assert.ok(start !== -1 && end > start);
  const injected = src.slice(start, end);
  for (const mutator of [
    "appendChild",
    "insertBefore",
    "removeChild",
    ".remove(",
    "innerHTML",
    "outerHTML",
    "setAttribute",
    "classList",
    "document.createElement",
    "MutationObserver",
    "setInterval",
  ]) {
    assert.ok(!injected.includes(mutator), `readPageDom must not use ${mutator}`);
  }
});

// Nominatim address objects captured live 2026-12-21 (zoom=12, ja).
test("locality from Nominatim reverse geocode (map-centre fallback)", () => {
  // Yokohama centre: designated-city ward is dropped, as with addresses.
  assert.equal(
    core.formatLocalityFromNominatim({
      suburb: "中区", city: "横浜市", province: "神奈川県", country_code: "jp",
    }),
    "横浜市、神奈川県"
  );
  // Tokyo special ward: city=区, no province; 東京都 from the ISO code.
  assert.equal(
    core.formatLocalityFromNominatim({
      city: "千代田区", "ISO3166-2-lvl4": "JP-13", country_code: "jp",
    }),
    "千代田区、東京都"
  );
  assert.equal(
    core.formatLocalityFromNominatim({
      village: "嬬恋村", county: "吾妻郡", province: "群馬県", country_code: "jp",
    }),
    "嬬恋村、群馬県"
  );
  assert.equal(
    core.formatLocalityFromNominatim({ city: "デンバー", state: "コロラド州", country_code: "us" }),
    "デンバー、コロラド州"
  );
  assert.equal(core.formatLocalityFromNominatim(null), null);
  assert.equal(core.formatLocalityFromNominatim({ country: "日本" }), null);
});

test("withLocality makes the compound code presentable", () => {
  // Search-results list: centre only, no locality from the page.
  const info = core.buildInfo(
    "https://www.google.com/maps/search/%E3%83%91%E3%83%BC%E3%82%AD%E3%83%B3%E3%82%B0%E3%82%A8%E3%83%AA%E3%82%A2/@35.455,139.645,13z/data=!3m1!4b1?entry=ttu",
    { name: "パーキングエリア" }
  );
  assert.equal(info.plusLocalDisplay, null);
  core.withLocality(info, "横浜市、神奈川県");
  assert.equal(info.plusLocalDisplay, info.plusLocal + " 横浜市、神奈川県");
  assert.equal(info.defaultGoName, info.plusLocalDisplay);
  assert.match(core.buildCopyAll(info), /ローカルコード: .+ 横浜市、神奈川県/);
});
