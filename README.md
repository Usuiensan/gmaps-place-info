# Googleマップ地点情報 Chrome拡張機能

Googleマップの左側パネル領域にパネルを出し、**今クリックしている場所**について以下を表示・コピーできるようにする拡張機能です。

- 座標（場所の座標。地図中心ではない）
- 住所（表示されている場合）
- Place ID（`ChIJ…`）
- CID
- Feature ID（`0x…:0x…`）
- GoogleマップURL（CIDがあれば `https://maps.google.com/?cid=…`、なければPlace ID／座標URL）
- Plus Code フルコード（10桁）
- Plus Code ローカルコード（先頭4文字を落としたもの＋地名。地名はGoogle表示のプラスコード行や住所から取得。地名が取れない場合は単体では解決できないため表示せず、フルコードを使う）
- デンソーマップコード（`*`以降の高精度部込み。省略しても使えます）
- go.usuiensan.dev リンク（名称はパネル上で編集でき、リンクに即反映）
- 「全部コピー」で上記をテキストブロックとして一括コピー

場所を選択していないとき（検索結果一覧・通常の地図表示）は、地図中心の値を「地図中心（場所未選択）」と明示して表示します。何もない場所をクリックしたときの下部カードや、右クリックメニューの座標も拾ってその地点の値を表示します（この場合はURLが変わらないため、ページ内表示から座標を取得しています）。経路検索画面では目的地の値を表示します。

## インストール（パッケージ化されていない拡張機能）

1. [Releases](https://github.com/Usuiensan/gmaps-place-info/releases) から最新の `gmaps-place-info-v*.zip` をダウンロードして展開する
2. Chromeで `chrome://extensions` を開く
3. 右上の「デベロッパー モード」をオンにする
4. 「パッケージ化されていない拡張機能を読み込む」で展開した中の `extension/` フォルダ（`manifest.json` があるフォルダ）を選ぶ
5. Googleマップを開いて場所をクリックすると、左側パネル領域にパネルが出ます

更新は、新しいzipを同じフォルダに上書き展開して、`chrome://extensions` の再読み込みボタンを押すだけです（Chromeの仕様上、Webストア外の拡張機能は自動更新できません）。

パネルは左側パネルの住所行のすぐ上に差し込まれます（左パネルが無い画面では左上に浮動表示）。「－」・拡張機能アイコン・`Alt+Shift+G` で開閉でき、開閉状態は保存されます。

対応ドメインは `www.google.com/maps`、`maps.google.com`、`www.google.co.jp/maps`、`maps.google.co.jp` です。他の国別ドメインで使う場合は `manifest.json` の `content_scripts.matches` に追加してください。

## 仕組み

ネットワークアクセスもAPIキーも使いません。すべてURLとページ内表示からの計算です。

- 座標・Feature IDはURLの `data=` セグメント（`!1s0x…:0x…!8m2!3d<lat>!4d<lon>`）から取得します。`@lat,lon` の地図中心や `!2d/!3d` の表示中心とは区別しています。
- CIDはFeature ID後半の16進数を10進数にしたもの、Place IDはFeature IDの2つの64bit値を protobuf `{1:{1:fixed64, 2:fixed64}}` に詰めて base64url 化したもの（Google非公開の形式ですが長年安定しています）。
- 住所・ピン（何もない場所のクリック）にはFeature IDがないため、Place ID／CIDは「なし」と表示します（推測で作りません）。
- Plus Codeは公式 Open Location Code 実装（`extension/lib/olc.js`、Apache-2.0）で10桁を計算し、ローカルコードは先頭4文字を落とした複合コード形式です。
- マップコードは go.usuiensan.dev 本体（`Usuiensan/movilink-url-maker` の `src/mapcode.js`、NaviCon逆解析で検証済みのゾーン表）をそのまま同梱しています。本体側を更新したら `extension/lib/mapcode.js` も差し替えてください（先頭コメント参照）。

権限は `storage`（開閉状態の保存）のみです。

## リリース管理

taxi-joke-meter と同じ方式です。`main` への push（PRマージ含む）のたびに `.github/workflows/release.yml` がテスト→zip作成→タグ `v0.1.<run_number>` と GitHub Release（zip添付）を作成します。manifest の version も `0.1.<run_number>` に差し替えて zip に入れます（リポジトリ内の `0.1.0` は開発用プレースホルダ）。

- `release.yml` の作り直し・リネームは厳禁（run_number が振り直されバージョンが逆行します）
- リリースが失敗したらダミーコミットではなく Actions の Re-run で復旧します（後続リリースが出た後の Re-run は Latest が古い版に戻るので避ける）
- マイナーバージョンを上げる場合は release.yml の `0.1.` を変えます

## 開発

```sh
node --test test/core.test.js
python3 scripts/make-icons.py   # アイコンPNG生成（リポジトリには含めない）
```

`extension/lib/core.js` がURL解析と各コード生成の純粋ロジックで、既知値（東京駅、横浜駅東口喫煙所、公開されているPlace ID⇔Feature IDの対応など）でテストしています。
