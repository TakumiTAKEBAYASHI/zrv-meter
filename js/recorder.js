// 走行の記録。値・G・GPSを、この端末のブラウザ内（IndexedDB）に保存する。外部には送らない
// 1行 = [開始からのミリ秒, 種類, ...]。種類: 数値=PID / 'g'=[左右, 前後] / 'p'=[緯度, 経度, 誤差m] / 'y'=回転の速さ（度/秒、軸の並び2通り）
const FLUSH_MS = 5000; // 途中で閉じられても、失うのはこの時間分まで
const KEEP_MS = 1500; // 値が同じでも、この間隔では残す（受信が続いていたことが分かるように）
const G_MS = 100;
const TURN_MS = 200;
const round = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, n]) => [k, round(n)])) : v);

const done = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const range = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);

export class LogStore {
  async #db() {
    this.opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('zrv-log', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('trips', { keyPath: 'start' });
        req.result.createObjectStore('chunks', { keyPath: ['trip', 'seq'] });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.opening;
  }

  async #run(mode, work) {
    const tx = (await this.#db()).transaction(['trips', 'chunks'], mode);
    const finished = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('保存できませんでした'));
    });
    const [result] = await Promise.all([work(tx.objectStore('trips'), tx.objectStore('chunks')), finished]);
    return result;
  }

  add(trip, seq, rows) {
    return this.#run('readwrite', (trips, chunks) => { trips.put(trip); chunks.put({ trip: trip.start, seq, rows }); });
  }
  list() { return this.#run('readonly', (trips) => done(trips.getAll())); }
  async load(start) {
    const [trip, chunks] = await this.#run('readonly', (trips, c) => Promise.all([done(trips.get(start)), done(c.getAll(range(start)))]));
    return { format: 'zrv-meter-log', version: 1, ...trip, rows: chunks.flatMap((c) => c.rows) };
  }
  remove(start) {
    return this.#run('readwrite', (trips, chunks) => { trips.delete(start); chunks.delete(range(start)); });
  }
}

export class Recorder {
  constructor(store, onError = () => {}) {
    this.store = store;
    this.onError = onError;
    this.trip = null;
    this.saving = Promise.resolve();
  }

  start({ supported, demo }, now = Date.now()) {
    this.trip = { start: now, end: now, demo, km: 0, gps: 0, supported: [...supported] };
    this.rows = [];
    this.seq = 0;
    this.last = new Map();
    this.gAt = 0;
    this.gpsAt = 0;
    this.turnAt = 0;
    this.kmAt = now;
    this.flushAt = now;
  }

  // values: Poller の値（PID → { value, at }）、g: { lat, long } か null
  tick(values, g, now = Date.now()) {
    const { trip } = this;
    if (!trip) return;
    for (const [pid, s] of values) {
      const old = this.last.get(pid);
      if (s.at < trip.start || old?.at === s.at) continue;
      const value = round(s.value);
      const text = JSON.stringify(value);
      if (old && old.text === text && s.at - old.at < KEEP_MS) continue;
      this.last.set(pid, { at: s.at, text });
      this.rows.push([s.at - trip.start, pid, value]);
    }
    if (g && now - this.gAt >= G_MS - 10) {
      this.gAt = now;
      this.rows.push([now - trip.start, 'g', round(g.lat), round(g.long)]);
    }
    const speed = values.get(0x0d);
    if (speed && now - speed.at < 3000) trip.km += (speed.value * Math.min(1000, now - this.kmAt)) / 3.6e6;
    this.kmAt = now;
    if (now - this.flushAt >= FLUSH_MS) this.flush(now);
  }

  // take: 前回からの平均の回転の速さを取り出す関数
  turn(take, now = Date.now()) {
    if (!this.trip || now - this.turnAt < TURN_MS - 10) return;
    const y = take();
    if (!y) return;
    this.turnAt = now;
    this.rows.push([now - this.trip.start, 'y', round(y[0]), round(y[1])]);
  }

  place({ latitude, longitude, accuracy }, now = Date.now()) {
    if (!this.trip) return;
    this.gpsAt = now;
    this.trip.gps++;
    this.rows.push([now - this.trip.start, 'p', Number(latitude.toFixed(6)), Number(longitude.toFixed(6)), Math.round(accuracy)]);
  }

  flush(now = Date.now()) {
    const { trip, rows } = this;
    if (!trip) return this.saving;
    this.flushAt = now;
    if (!rows.length) return this.saving;
    this.rows = [];
    trip.end = now;
    const copy = { ...trip }, seq = this.seq++;
    this.saving = this.saving.then(() => this.store.add(copy, seq, rows)).catch((e) => this.onError(e));
    return this.saving;
  }

  stop() {
    const saved = this.flush();
    this.trip = null;
    return saved;
  }
}
