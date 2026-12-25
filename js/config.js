// ===== 画面の設定ファイル =====
// 並び順・表示項目・上限値はここだけを変えれば反映されます。
// 使える項目の id は js/metrics.js にあります。
export const config = {
  powerUnit: 'PS', // 'PS'（馬力）または 'kW'

  // 上から順に表示します
  layout: [
    { type: 'hero', metric: 'speed' },
    { type: 'bar', metric: 'rpm', max: 7000 },
    { type: 'bar', metric: 'enginePower', max: 110 }, // max は kW で指定（表示単位に関係なく）
    { type: 'balance', metric: 'hybridPower', max: 50 }, // kW。中央が0。右=アシスト、左=回生
    { type: 'tiles', metrics: ['soc', 'coolant', 'hvVoltage', 'fuelLevel'] },
  ],

  // エンジン出力の推定に使う値（車が実トルクを返さない場合のみ使用）
  engine: { displacementL: 1.993, efficiency: 0.36 },

  // ユニットが見つかるのに通信できないとき、BLEサービスUUIDをここに追加
  extraServices: [],
};
