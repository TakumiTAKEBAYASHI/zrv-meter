# ZR-V Meter

BLE接続のELM327系OBD2ユニット（MAXWIN M-OBD-V01A）から車両情報を読み、iPhoneに表示するWebアプリ。
対象は 2023年式 ZR-V e:HEV、iPhoneでは [Bluefy](https://apps.apple.com/jp/app/bluefy/id1492822055) で開く。

- PCで確認: `npm start` → http://localhost:5173/ （`?demo` を付けるとデモ走行）
- テスト: `npm test`
- 表示項目・並び順・上限値の変更: `js/config.js`（使える項目は `js/metrics.js`）
- iPhoneで使うにはHTTPSでの公開が必要（ビルド不要。`index.html`・`css`・`js` を置くだけ）

## 仕様
- 車に送るのは標準の読み取り要求（Mode 01）だけ。それ以外は `js/elm.js` で拒否する。
- 診断の「ランプ信号を調べる」は、端子に流れている通信を聞くだけで、車には何も送らない（`js/lamps.js`）。停車中のみ。
- 車両データは外部に送信しない。
- ハイブリッド出力 = HVバッテリーの電圧×電流（PID 9A）。正が駆動（EV走行時の馬力）、負が回生・充電。
- エンジン出力 = 実トルク×基準トルク×回転数。車が非対応なら燃料流量・空気量・負荷から推定（ZR-Vは空気量 PID 66 を使用）し「推定」と表示する。
- PID 9A の換算と符号は、同じ車・同じユニットのCar Scannerの記録と一致することを確認済み。
- ZR-Vは6個のECUが応答する。全ECUに尋ねるとユニットのバッファがあふれるため、必要な項目を持つECU（10 と 01）に個別に尋ねる。
- 横画面のGメーターはiPhoneの加速度センサーを使う（`js/gforce.js`）。画面が運転者側を向いている前提。
- `sample/`（実走行の記録）は公開しない。
