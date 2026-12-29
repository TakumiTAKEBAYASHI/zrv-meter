// ===== 画面の設定ファイル =====
// 並び順・表示項目・上限値はここだけを変えれば反映されます。
// 使える項目の id は js/metrics.js にあります。
export const config = {
  powerUnit: 'PS', // 'PS'（馬力）または 'kW'

  // 縦画面: 上から順に表示します
  layout: [
    { type: 'hero', metric: 'speed' },
    { type: 'bar', metric: 'rpm', max: 7000 },
    { type: 'bar', metric: 'enginePower', max: 110 }, // max は kW で指定（表示単位に関係なく）
    { type: 'balance', metric: 'hybridPower', max: 50 }, // kW。中央が0。右=アシスト、左=回生
    { type: 'tiles', metrics: ['soc', 'coolant', 'hvVoltage', 'fuelLevel'] },
  ],

  // 横画面
  landscape: {
    rpmMax: 7000,
    redFrom: 6000, // 赤く表示し始める回転数（見た目用。車の実際のレッドゾーンではない）
    // シフトランプ: from で外側が点灯し始め、to で中央まで全部点灯、redFrom 以上で点滅
    shiftLamps: { from: 3000, to: 5800 },
    hybridMax: 50, // kW
    engineMax: 110, // kW
    dialsRpm: { max: 6000, redFrom: 5000 }, // 2つの円のデザインの回転数。赤い範囲は見た目用
    speedMax: 180, // 2つの円のデザインの、車速の目盛りの上限（20の倍数）
    systemMax: 135, // kW。システム出力の100%（走行用モーターの最高出力 184PS）
    gMax: 0.6, // Gメーターの外周
    showCar: true, // 中央下のタップで、車のアイコン（ブレーキ・ライト・後退灯）にも切り替わる
    grid: ['coolant', 'soc', 'hvVoltage', 'hvCurrent', 'aux12v', 'intakePressure'], // 中央下の6項目
    shortLabels: { soc: '電池', hvVoltage: '電圧', hvCurrent: '電流', aux12v: '12V', intakePressure: '吸気圧' },
  },

  // タイヤの空気圧と温度。この範囲を外れると赤く表示する（値は PMC-0001 の初期設定）
  tires: { min: 190, max: 280, maxTemp: 65 }, // kPa、°C

  // エンジン出力の推定に使う値（車が実トルクを返さない場合のみ使用）
  engine: { displacementL: 1.993, efficiency: 0.36 },

  // ユニットが見つかるのに通信できないとき、BLEサービスUUIDをここに追加
  extraServices: [],
};
