# e-paper-frame

NAS やローカルの写真を、13.3 インチ電子ペーパー（Seeed Spectra 6 / 1200×1600 / 6 色）に定時表示するフォトフレームです。

- **server/**: 写真を選んで電子ペーパー向けの画像（`frame.bin`）を作り、HTTP で配信します。Docker で動かせます。
- **device/**: XIAO ESP32-S3 Plus + EE02 ドライバ基板のファームウェアです。定時に起動して画像を取得し、描画してスリープします。

![生成画像の例](./images/frame.png)

## 必要なもの

### ハードウェア

- [XIAO ePaper DIY Kit - 13.3" Color ePaper Display（EE02）](https://jp.seeedstudio.com/XIAO-ePaper-DIY-Kit-EE02-for-13-3-Spectratm-6-E-Ink.html)
  - XIAO ESP32-S3 Plus、EE02 ドライバ基板、13.3 インチ E Ink Spectra 6 を含みます。
- 写真の保存先（いずれか）
  - FTP で読める NAS
  - サーバーを動かすマシン上の写真フォルダ

### ソフトウェア

- **server 側**
  - Docker（Docker Desktop / Rancher Desktop など）。または Node.js（Dockerfile は Node 24 を使用）
- **device 側**
  - Arduino IDE または arduino-cli
  - ボード: `esp32:esp32` **3.3.13**（4.0.0 では Seeed_GFX2 がコンパイルできません）
  - ライブラリ: [Seeed_GFX2](https://github.com/Seeed-Studio/Seeed_GFX2)（`~/Documents/Arduino/libraries/` に配置）

## 全体の流れ

1. `server` が写真のフォルダ（NAS の FTP またはローカル）から写真をランダムに 1 枚選びます。
2. EXIF から撮影日時・カメラ名・レンズ名を読みます。
3. 写真を 1200×1600 のキャンバスに配置し、6 色にディザリングして `server/dist/frame.bin` を作ります。
4. `server` が `http://<サーバーIP>:4321/frame.bin` で配信します。
5. ESP32 は 6:00 / 9:00 / 12:00 / 15:00 / 18:00 / 21:00（JST）に起動し、Wi-Fi と NTP で時刻を合わせ、画像を取得して描画し、次の時刻までディープスリープします。取得に失敗した場合は 15 分後に 1 回だけ再試行し、それも失敗した場合は次の時刻まで取得せず待機します。予定時刻より早く起きた場合は、予定時刻まで取得せず待機します。

生成は 5:55 / 8:55 / 11:55 / 14:55 / 17:55 / 20:55（JST）に行い、ESP32 の取得時刻より前に新しい画像を用意します。

## 表示のルール

- 日付（`'YY MM DD` 形式、赤・DSEG7 Classic Regular フォント）は写真の右下に重ねて表示します。
- カメラ名とレンズ名は写真の下に表示します（Helvetica 相当、Linux では Liberation Sans）。
- 暗い写真（平均輝度 80 未満）は背景を黒、文字を白にします。それ以外は背景白、文字黒です。
- 横位置・縦位置で写真の枠を切り替えます。

## server/

### 構成

| ファイル | 役割 |
| --- | --- |
| `scripts/pick-photo.mjs` | 写真の候補を取得し、1 枚選んで EXIF を読みます（前回と同じ写真は除外）。 |
| `scripts/build.mjs` | 画像の生成（リサイズ、ぼかし、ディザリング、文字描画、`frame.bin` と `frame.png` の出力）。 |
| `scripts/serve.mjs` | `dist/` を配信するだけの HTTP サーバー（既定ポート 4321）。 |
| `scripts/preview.html` | `dist/index.html` の元になるプレビュー用ページ。 |
| `Dockerfile` / `docker-entrypoint.sh` / `compose.yaml` | コンテナ化と定時生成（supercronic）。 |

### 設定（環境変数）

写真の取得元は次のどちらかです。

- **FTP（NAS）**: `FTP_HOST`、`FTP_PORT`（既定 21）、`FTP_USER`、`FTP_PASSWORD`、`FTP_PHOTO_DIR`（写真のあるフォルダ。既定は `/`）。
- **ローカル**: `FTP_HOST` が未設定のとき、`PHOTO_DIR`（既定は `image/`、ルートからの相対パス）の JPEG を使います。

その他:

- `PORT`: 配信ポート（既定 4321）。
- `CRON_SCHEDULE`: コンテナ内の生成スケジュール（既定 `55 5,8,11,14,17,20 * * *`）。
- `TZ`: コンテナでは `Asia/Tokyo`。
- `DIGITAL_FONT_PATH`: 日付フォント（DSEG7 Classic Regular）の ttf のパス。Docker では既定値のまま使えます。

設定は `server/.env` に書きます。**このファイルは Git に含めないでください**（`.gitignore` と `.dockerignore` で除外しています）。

### 実行方法

ローカルで実行する場合:

```sh
cd server
npm install
npm run build   # 写真を 1 枚選んで dist/ を作成
npm run serve   # http://localhost:4321/frame.bin で配信
```

`npm run build` は `.env` を読み込みます（`--env-file-if-exists=.env`）。

日付フォントは既定で `/usr/share/fonts/truetype/dseg/DSEG7Classic-Regular.ttf`（Docker の `fonts-dseg` パッケージ）を使います。macOS などで実行する場合は、DSEG7 Classic Regular の ttf を用意し、`.env` に `DIGITAL_FONT_PATH=<ttf のパス>` を設定してください。フォントは [DSEG](https://www.keshikan.net/fonts-e.html) から入手できます（SIL Open Font License 1.1）。

Docker で実行する場合:

```sh
cd server
docker compose up -d --build
```

- `dist/`（生成物）と `.state/`（前回の写真の記録）をホストに保存します。
- 写真のフォルダ `../image` を `/photos`（読み取り専用）にマウントします。ローカル写真を使う場合に利用します。
- コンテナ内で定時生成（supercronic）と配信（serve.mjs）を同時に動かします。

注意: Docker の VM から NAS の FTP に接続できない場合があります。その場合はコンテナ内で `npm run build` が `ECONNREFUSED` で失敗します。Docker を再起動すると直ることがありました。

## device/

ESP32-S3 側のファームウェアです。Arduino IDE / arduino-cli で書き込みます。

### 設定

`device/paperframe/secrets.h` を作成します（Git には含めません）。

```c
#define WIFI_SSID "your-ssid"
#define WIFI_PASS "your-password"
#define FRAME_URL "http://<サーバーのIP>:4321/frame.bin"
```

### 書き込み（推奨: upload.sh）

リポジトリのルートで実行します。

```sh
./device/upload.sh
```

`upload.sh` は次の処理を行います。

1. `arduino-cli compile` でビルドします。
2. `/dev/cu.usbmodem*` が現れるまで最大 60 秒待ちます（macOS の例。Linux などではポート名を合わせてください）。
3. 見つかったポートに `arduino-cli upload` で書き込みます（失敗時は最大 3 回まで再試行）。

このボードには BOOT ボタンがありません。スクリプトを実行したら、ESP32 の USB ケーブルを抜き差しして、ポートを認識させてください。ディープスリープ中は USB が切れるため、書き込み時はケーブルを挿し直す必要があります。

手動で行う場合は次のとおりです。

```sh
arduino-cli compile --fqbn esp32:esp32:XIAO_ESP32S3:PSRAM=opi device/paperframe
arduino-cli upload  --fqbn esp32:esp32:XIAO_ESP32S3:PSRAM=opi -p /dev/cu.usbmodemXXXX device/paperframe
```

ポートが見つからないときは、BOOT を押したまま RESET を押して離し、数秒後に BOOT を離します（BOOT ボタンがある基板の場合）。

### 動作

- 起動時に Wi-Fi 接続（20 秒まで）、NTP で時刻同期（JST）、`FRAME_URL` から画像を取得します。
- 描画は Seeed_GFX2 の `pushImage4BPP` と `refresh` で行います。
- 次の 6:00 / 9:00 / 12:00 / 15:00 / 18:00 / 21:00 までディープスリープします。失敗時は 15 分後に 1 回だけ再試行します。再試行も失敗した場合は次の時刻まで待機します。
- シリアルに `boot` や `fetch OK` などのログを出します（USB 接続中のみ見えます）。

## 既知の注意点

- 画像の色は 6 色の近似です。Seeed の色コードに合わせています（`server/scripts/build.mjs` の `PALETTE` と `PANEL_CODE`）。
- 実機の表示位置は、中央から左に約 15px ずらす補正（`SHIFT_X = -15`）を入れています。
- 暗い写真はディザリングのノイズが目立つことがあります。

## ライセンス

[MIT License](./LICENSE)
