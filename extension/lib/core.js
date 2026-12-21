// Pure parsing / formatting logic for the Google Maps place-info popup.
//
// Everything here is derived from the Maps URL (plus a few strings the
// popup reads from the DOM on click: the panel heading, the plus-code row
// and the address row). No network access, no API key.
//
// Identifier relations (observed, stable for years, not documented by
// Google):
//   Feature ID (FTID)  0x<16 hex>:0x<16 hex>   in the URL data= segment
//   CID                second FTID half as a decimal integer
//   Place ID (ChIJ…)   the two FTID halves packed as a protobuf message
//                      { 1: { 1: fixed64 a, 2: fixed64 b } } and
//                      base64url-encoded without padding
// Address / dropped-pin places may have no FTID; then Place ID / CID are
// reported as absent rather than guessed.
(function (global) {
  "use strict";

  var OpenLocationCodeCtor =
    global.OpenLocationCode ||
    (typeof require === "function"
      ? require("./olc.js").OpenLocationCode
      : null);
  var densoMapcodeFn =
    global.densoMapcode ||
    (typeof require === "function"
      ? require("./mapcode.js").densoMapcode
      : null);

  var FTID_RE = "0x[0-9a-fA-F]{1,16}:0x[0-9a-fA-F]{1,16}";
  var PLACE_ID_RE = "(?:ChIJ|GhIJ|Ei)[A-Za-z0-9_-]{10,}";
  var PLUS_CODE_RE =
    /[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{2,}/;

  function isValidLatLon(lat, lon) {
    return (
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      lat >= -90 &&
      lat <= 90 &&
      lon >= -180 &&
      lon <= 180 &&
      !(lat === 0 && lon === 0)
    );
  }

  // Keep up to 7 decimal places (~1 cm), trimming trailing zeros, so the
  // coordinates copied out match what Google put in the URL.
  function formatCoord(value) {
    var s = Number(value).toFixed(7);
    if (s.indexOf(".") !== -1) {
      s = s.replace(/0+$/, "").replace(/\.$/, "");
    }
    return s;
  }

  function decodeSegment(segment) {
    try {
      return decodeURIComponent(segment.replace(/\+/g, " ")).trim();
    } catch (e) {
      return segment.replace(/\+/g, " ").trim();
    }
  }

  function looksLikeCoordOrCode(name) {
    if (!name) return true;
    if (/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(name)) return true;
    if (/^-?\d+(\.\d+)?°/.test(name)) return true; // DMS heading
    if (PLUS_CODE_RE.test(name.replace(/\s/g, "")) && name.length <= 30) {
      // e.g. "8Q7XMQJ8+FR" or "MQJ8+FR 千代田区、東京都"
      if (/^[23456789CFGHJMPQRVWX]{2,8}\+/.test(name)) return true;
    }
    if (/^place_id:/i.test(name)) return true;
    return false;
  }

  function ftidToPlaceId(ftid) {
    var parts = String(ftid).split(":");
    if (parts.length !== 2) return null;
    var a, b;
    try {
      a = BigInt(parts[0]);
      b = BigInt(parts[1]);
    } catch (e) {
      return null;
    }
    if (a === 0n || b === 0n) return null; // e.g. a single-review link
    var bytes = new Uint8Array(20);
    var view = new DataView(bytes.buffer);
    bytes[0] = 0x0a; // field 1, length-delimited
    bytes[1] = 0x12; // length 18
    bytes[2] = 0x09; // inner field 1, fixed64
    view.setBigUint64(3, a, true);
    bytes[11] = 0x11; // inner field 2, fixed64
    view.setBigUint64(12, b, true);
    var binary = "";
    bytes.forEach(function (byte) {
      binary += String.fromCharCode(byte);
    });
    var b64 =
      typeof btoa === "function"
        ? btoa(binary)
        : Buffer.from(bytes).toString("base64");
    return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function cidFromFtid(ftid) {
    var parts = String(ftid).split(":");
    if (parts.length !== 2) return null;
    try {
      var b = BigInt(parts[1]);
      return b === 0n ? null : b.toString(10);
    } catch (e) {
      return null;
    }
  }

  // Parse a Google Maps URL into the clicked place (or, when no place is
  // selected, the map centre, clearly labelled via coordSource).
  function parseMapsUrl(urlString) {
    var result = {
      name: null,
      lat: null,
      lon: null,
      coordSource: null, // place | pin | path | query | centre | streetview
      ftid: null,
      cid: null,
      placeId: null,
      centre: null,
      kind: "map", // place | search | directions | streetview | map
      currentUrl: urlString,
    };
    var url;
    try {
      url = new URL(urlString);
    } catch (e) {
      return result;
    }
    var path = url.pathname;
    var params = url.searchParams;
    var decodedUrl = urlString;
    try {
      decodedUrl = decodeURIComponent(urlString);
    } catch (e) {
      /* keep raw */
    }

    if (/\/maps\/place\//.test(path)) result.kind = "place";
    else if (/\/maps\/search\//.test(path)) result.kind = "search";
    else if (/\/maps\/dir\//.test(path)) result.kind = "directions";
    else if (
      params.get("map_action") === "pano" ||
      /\/maps\/@[^/]*,3a,/.test(path)
    ) {
      result.kind = "streetview";
    }

    // Map centre: /@<lat>,<lon>,<zoom>z (or ,3a,75y,... in Street View).
    // This is the camera, NOT the place; only a fallback.
    var centreMatch = path.match(
      /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,|$)/
    );
    if (centreMatch) {
      var clat = Number(centreMatch[1]);
      var clon = Number(centreMatch[2]);
      if (isValidLatLon(clat, clon)) result.centre = { lat: clat, lon: clon };
    }

    // Name from the path: /maps/place/<name>/, /maps/search/<query>/,
    // /maps/dir/<origin>/<destination>/ (destination is the last segment).
    var segments = path.split("/").filter(Boolean);
    var mapsIdx = segments.indexOf("maps");
    if (mapsIdx !== -1 && segments.length > mapsIdx + 2) {
      var kindSeg = segments[mapsIdx + 1];
      var nameSeg = null;
      if (kindSeg === "place" || kindSeg === "search") {
        nameSeg = segments[mapsIdx + 2];
      } else if (kindSeg === "dir") {
        // Segments after dir/ up to the @centre segment.
        var dirSegs = segments
          .slice(mapsIdx + 2)
          .filter(function (s) {
            return s.charAt(0) !== "@" && s.indexOf("data=") !== 0;
          });
        if (dirSegs.length > 0) nameSeg = dirSegs[dirSegs.length - 1];
      }
      if (nameSeg && nameSeg.charAt(0) !== "@") {
        var candidate = decodeSegment(nameSeg);
        if (!looksLikeCoordOrCode(candidate)) result.name = candidate;
        // /maps/place/<lat>,<lon>/ dropped-pin form.
        var pathCoord = candidate.match(
          /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/
        );
        if (pathCoord && result.kind === "place") {
          var plat = Number(pathCoord[1]);
          var plon = Number(pathCoord[2]);
          if (isValidLatLon(plat, plon)) {
            result.lat = plat;
            result.lon = plon;
            result.coordSource = "path";
          }
        }
      }
    }

    // FTID + coordinate groups in the data= segment.
    //   Place page:  !1s<ftid>!8m2!3d<lat>!4d<lon>
    //   Directions:  !1s<ftid>!2m2!1d<lon>!2d<lat>   (one per waypoint)
    // The viewport centre is !1m3!1d<dist>!2d<lon>!3d<lat> and must not be
    // mistaken for the place, hence the anchored patterns.
    var groups = [];
    var groupRe = new RegExp(
      "!1s(" +
        FTID_RE +
        ")(?:!8m2!3d(-?\\d+(?:\\.\\d+)?)!4d(-?\\d+(?:\\.\\d+)?)|!2m2!1d(-?\\d+(?:\\.\\d+)?)!2d(-?\\d+(?:\\.\\d+)?))?",
      "gi"
    );
    var m;
    while ((m = groupRe.exec(decodedUrl)) !== null) {
      var g = { ftid: m[1].toLowerCase(), lat: null, lon: null };
      if (m[2] !== undefined) {
        g.lat = Number(m[2]);
        g.lon = Number(m[3]);
      } else if (m[4] !== undefined) {
        g.lon = Number(m[4]);
        g.lat = Number(m[5]);
      }
      if (g.lat !== null && !isValidLatLon(g.lat, g.lon)) {
        g.lat = g.lon = null;
      }
      groups.push(g);
    }

    // A bare !8m2!3d<lat>!4d<lon> with no FTID: dropped pin / address.
    var pinMatch = decodedUrl.match(
      /!8m2!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/
    );

    if (result.kind === "directions" && groups.length > 0) {
      var dest = groups[groups.length - 1];
      result.ftid = dest.ftid;
      if (dest.lat !== null) {
        result.lat = dest.lat;
        result.lon = dest.lon;
        result.coordSource = "place";
      }
    } else if (groups.length > 0) {
      // The open place panel is the group carrying coordinates; if several
      // do (rare), the first is the clicked place.
      var withCoords = groups.filter(function (g) {
        return g.lat !== null;
      });
      var chosen = withCoords.length > 0 ? withCoords[0] : groups[0];
      result.ftid = chosen.ftid;
      if (chosen.lat !== null) {
        result.lat = chosen.lat;
        result.lon = chosen.lon;
        result.coordSource = "place";
      }
    }
    if (result.lat === null && pinMatch) {
      var pinLat = Number(pinMatch[1]);
      var pinLon = Number(pinMatch[2]);
      if (isValidLatLon(pinLat, pinLon)) {
        result.lat = pinLat;
        result.lon = pinLon;
        result.coordSource = result.ftid ? "place" : "pin";
      }
    }

    // Query-parameter forms.
    var ftidParam = params.get("ftid");
    if (!result.ftid && ftidParam && new RegExp("^" + FTID_RE + "$", "i").test(ftidParam)) {
      result.ftid = ftidParam.toLowerCase();
    }
    var cidParam = params.get("cid") || params.get("ludocid");
    if (cidParam && /^\d+$/.test(cidParam)) result.cid = cidParam;

    var placeIdParam =
      params.get("query_place_id") ||
      params.get("destination_place_id") ||
      params.get("place_id");
    if (!placeIdParam) {
      var q = params.get("q") || params.get("query") || "";
      var qm = q.match(new RegExp("place_id:(" + PLACE_ID_RE + ")"));
      if (qm) placeIdParam = qm[1];
    }
    if (!placeIdParam) {
      // !1s<ChIJ…> in the data segment (address-type places).
      var pidMatch = decodedUrl.match(new RegExp("!1s(" + PLACE_ID_RE + ")"));
      if (pidMatch) placeIdParam = pidMatch[1];
    }
    if (placeIdParam) result.placeId = placeIdParam;

    if (result.lat === null) {
      var coordParams = ["q", "query", "ll", "center", "viewpoint", "destination"];
      for (var i = 0; i < coordParams.length; i++) {
        var v = params.get(coordParams[i]);
        if (!v) continue;
        var cm = v.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
        if (cm && isValidLatLon(Number(cm[1]), Number(cm[2]))) {
          result.lat = Number(cm[1]);
          result.lon = Number(cm[2]);
          result.coordSource = "query";
          break;
        }
      }
    }

    if (result.lat === null && result.centre) {
      result.lat = result.centre.lat;
      result.lon = result.centre.lon;
      result.coordSource =
        result.kind === "streetview" ? "streetview" : "centre";
    }

    if (result.ftid) {
      if (!result.cid) result.cid = cidFromFtid(result.ftid);
      if (!result.placeId) result.placeId = ftidToPlaceId(result.ftid);
    }
    return result;
  }

  // Extract "MQJ8+FR" and "千代田区、東京都" from the plus-code row text
  // Google shows in the place panel (aria-label or visible text).
  function parseDomPlusCode(text) {
    if (!text) return null;
    var m = String(text).match(PLUS_CODE_RE);
    if (!m) return null;
    var rest = String(text)
      .slice(m.index + m[0].length)
      .trim()
      .replace(/^[,、\s]+/, "");
    return { code: m[0], locality: rest || null };
  }

  // "〒100-0005 東京都千代田区丸の内１丁目" -> "千代田区、東京都",
  // "神奈川県横浜市西区…" -> "横浜市、神奈川県". Fallback for the local
  // plus code's locality when Google shows no plus-code row (address
  // panels and the empty-point click card have none; verified live
  // 2026-12-17).
  function parseLocalityFromAddress(address) {
    if (!address) return null;
    var text = String(address).replace(/〒\d{3}-\d{4}\s*/, "");
    var m = text.match(
      /(東京都|北海道|(?:京都|大阪)府|.{2,3}県)\s*([^\s、,]{1,12}?[市区町村])/
    );
    if (!m) return null;
    return m[2] + "、" + m[1];
  }

  // Build a go.usuiensan.dev URL the way the user shares them: Japanese
  // left readable, only characters that would break the query escaped.
  // The server itself replaces & and = in names with full-width forms.
  function buildGoUrl(name, lat, lon) {
    var clean = String(name || "")
      .trim()
      .replace(/&/g, "＆")
      .replace(/=/g, "＝");
    if (!clean) clean = formatCoord(lat) + "," + formatCoord(lon);
    var enc = function (s) {
      return s
        .replace(/%/g, "%25")
        .replace(/#/g, "%23")
        .replace(/\?/g, "%3F")
        .replace(/\+/g, "%2B")
        .replace(/\s/g, "%20");
    };
    return (
      "https://go.usuiensan.dev/movilink?name=" +
      enc(clean) +
      "&to=" +
      formatCoord(lat) +
      "," +
      formatCoord(lon) +
      "," +
      enc(clean)
    );
  }

  // Combine URL parse + DOM strings into everything the popup shows.
  // dom: { name, plusCodeText, address, pinCoords } (all optional).
  // pinCoords {lat, lon, name} comes from the card Google shows when an
  // empty point is clicked (the URL does not change then; verified live
  // 2026-12-17) or from the right-click menu's coordinate item.
  function buildInfo(urlString, dom) {
    dom = dom || {};
    var parsed = parseMapsUrl(urlString);
    if (
      dom.pinCoords &&
      !parsed.ftid &&
      (parsed.coordSource === "centre" || parsed.coordSource === null) &&
      isValidLatLon(dom.pinCoords.lat, dom.pinCoords.lon)
    ) {
      parsed.lat = dom.pinCoords.lat;
      parsed.lon = dom.pinCoords.lon;
      parsed.coordSource = "pin";
      parsed.fromDomPin = true;
      // The pin's own heading (address) or nothing; never the search
      // query that happens to be in the URL.
      parsed.name = dom.pinCoords.name || null;
      parsed.cid = null;
      parsed.placeId = null;
    }
    var info = {
      kind: parsed.kind,
      coordSource: parsed.coordSource,
      name: null,
      lat: parsed.lat,
      lon: parsed.lon,
      ftid: parsed.ftid,
      cid: parsed.cid,
      placeId: parsed.placeId,
      address: dom.address || null,
      currentUrl: urlString,
      plusFull: null,
      plusLocal: null,
      plusLocality: null,
      domPlusCode: parseDomPlusCode(dom.plusCodeText),
      mapcode: null,
      cidUrl: null,
      placeIdUrl: null,
      coordUrl: null,
      gmapsUrl: null,
    };

    var domName =
      dom.name && !looksLikeCoordOrCode(dom.name.trim())
        ? dom.name.trim()
        : null;
    // On a search-results list the heading is the query, not a place.
    if (parsed.kind === "search" && parsed.coordSource === "centre") {
      info.name = null;
    } else if (parsed.fromDomPin) {
      info.name = parsed.name; // card heading (address) beats the h1
    } else {
      info.name = domName || parsed.name;
    }
    // Directions path segments look like "池袋駅、〒171-0022 東京都…".
    if (info.name) {
      info.name = info.name.replace(/、〒\d{3}-\d{4}.*$/, "").trim();
    }

    if (info.lat !== null && info.lon !== null) {
      var latS = formatCoord(info.lat);
      var lonS = formatCoord(info.lon);
      info.coordText = latS + ", " + lonS;
      info.coordUrl =
        "https://www.google.com/maps/place/" + latS + "," + lonS;
      if (OpenLocationCodeCtor) {
        info.plusFull = new OpenLocationCodeCtor().encode(
          info.lat,
          info.lon,
          10
        );
        // Compound (local) code: drop the first four characters; the
        // locality name makes it recoverable. shorten() against the
        // point itself would over-shorten to "+FR", which Google never
        // displays, so it is deliberately not used.
        info.plusLocal = info.plusFull.slice(4);
      }
      if (densoMapcodeFn) {
        info.mapcode = densoMapcodeFn(info.lat, info.lon);
      }
    }
    if (info.domPlusCode && info.domPlusCode.locality) {
      info.plusLocality = info.domPlusCode.locality;
    } else {
      info.plusLocality =
        parseLocalityFromAddress(info.address) ||
        parseLocalityFromAddress(info.name);
    }
    if (info.cid) {
      info.cidUrl = "https://maps.google.com/?cid=" + info.cid;
    }
    if (info.placeId) {
      var query = info.name || info.coordText || "";
      info.placeIdUrl =
        "https://www.google.com/maps/search/?api=1&query=" +
        encodeURIComponent(query) +
        "&query_place_id=" +
        encodeURIComponent(info.placeId);
    }
    // A local (compound) code without its locality name cannot be
    // resolved at all, so it is only ever presented with the locality
    // attached. Without a locality, callers must use the full code.
    info.plusLocalDisplay =
      info.plusLocal && info.plusLocality
        ? info.plusLocal + " " + info.plusLocality
        : null;
    info.gmapsUrl = info.cidUrl || info.placeIdUrl || info.coordUrl;
    info.defaultGoName =
      info.name || info.plusLocalDisplay || info.plusFull || info.coordText;
    return info;
  }

  // Locality name from an OpenStreetMap Nominatim reverse-geocode
  // address object, in the same "市区町村、都道府県" form Google
  // shows. Used only as a fallback when the page itself offers no
  // locality (search-results list / map centre: the URL carries only
  // centre coordinates, and there is no address or plus-code row).
  // Designated-city wards (suburb) are dropped, matching
  // parseLocalityFromAddress; Tokyo special wards arrive as `city`
  // with no province, so 東京都 is restored from the ISO code.
  function formatLocalityFromNominatim(address) {
    if (!address) return null;
    var municipality =
      address.city ||
      address.town ||
      address.village ||
      address.municipality ||
      address.county ||
      null;
    var province = address.province || address.state || null;
    if (!province && address["ISO3166-2-lvl4"] === "JP-13") {
      province = "東京都";
    }
    if (municipality && province && municipality !== province) {
      return municipality + "、" + province;
    }
    return municipality || province || null;
  }

  // Attach a reverse-geocoded locality to an info object that had
  // none, so the compound (local) code becomes presentable. The
  // default go-link name follows if it was only the full code.
  function withLocality(info, locality) {
    if (!info || !locality || info.plusLocalDisplay) return info;
    info.plusLocality = locality;
    if (info.plusLocal) {
      info.plusLocalDisplay = info.plusLocal + " " + locality;
      if (!info.name) info.defaultGoName = info.plusLocalDisplay;
    }
    return info;
  }

  function buildCopyAll(info, goName) {
    var lines = [];
    var title = goName || info.name;
    if (title) lines.push(title);
    if (info.coordText) lines.push("座標: " + info.coordText);
    if (info.placeId) lines.push("Place ID: " + info.placeId);
    if (info.cid) lines.push("CID: " + info.cid);
    if (info.ftid) lines.push("Feature ID: " + info.ftid);
    if (info.gmapsUrl) lines.push("Googleマップ: " + info.gmapsUrl);
    if (info.plusFull) lines.push("Plus Code: " + info.plusFull);
    if (info.plusLocalDisplay) {
      lines.push("ローカルコード: " + info.plusLocalDisplay);
    }
    lines.push("MAPCODE: " + (info.mapcode || "算出できません"));
    if (info.lat !== null) {
      lines.push(
        "go.usuiensan.dev: " + buildGoUrl(goName || info.defaultGoName, info.lat, info.lon)
      );
    }
    return lines.join("\n");
  }

  var api = {
    parseMapsUrl: parseMapsUrl,
    buildInfo: buildInfo,
    buildGoUrl: buildGoUrl,
    buildCopyAll: buildCopyAll,
    ftidToPlaceId: ftidToPlaceId,
    cidFromFtid: cidFromFtid,
    parseDomPlusCode: parseDomPlusCode,
    parseLocalityFromAddress: parseLocalityFromAddress,
    formatLocalityFromNominatim: formatLocalityFromNominatim,
    withLocality: withLocality,
    formatCoord: formatCoord,
  };
  global.GmapsPlaceInfoCore = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
