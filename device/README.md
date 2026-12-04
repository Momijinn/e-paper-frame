# device

ESP32-S3（XIAO ESP32-S3 Plus + EE02 ドライバ基板）側のファームウェアです。

- `paperframe/paperframe.ino`: 定時に起動して `server` の `frame.bin` を取得し、電子ペーパーに描画してスリープします。
- `paperframe/secrets.h`: Wi-Fi と取得先 URL を書く設定ファイルです（Git には含めません）。

詳しい手順（設定、ビルド、書き込み、動作）はルートの `README.md` の device の節を参照してください。
