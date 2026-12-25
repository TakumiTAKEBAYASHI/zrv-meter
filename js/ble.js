// Web Bluetooth（iPhoneではBluefyなど）でELM327ユニットにつなぐ
const u = (n) => `0000${n}-0000-1000-8000-00805f9b34fb`;
const SERVICES = [
  u('fff0'), u('ffe0'), u('18f0'),
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  u('ae30'), u('ff00'), u('ffb0'), u('abf0'), u('ffe5'),
];

const KNOWN_CHARS = ['fff1', 'fff2', 'ffe1', '2af0', '2af1'].map(u);
// Bluefyは「FFF0」のような短い形式で返すのでそろえる
const full = (id) => (id.length === 4 ? u(id.toLowerCase()) : id.toLowerCase());
const known = (c) => (KNOWN_CHARS.includes(full(c.uuid)) ? 0 : 1);

const withTimeout = (p, ms, what) => {
  let t;
  return Promise.race([
    p,
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what}が時間切れです`)), ms); }),
  ]).finally(() => clearTimeout(t));
};

export class BleTransport {
  constructor(log = () => {}, extraServices = []) {
    this.log = log;
    this.services = [...SERVICES, ...extraServices.map((s) => s.toLowerCase())];
    this.onData = () => {};
    this.onDisconnect = () => {};
  }

  static get available() { return !!globalThis.navigator?.bluetooth; }

  // タップ操作の中から呼ぶ必要がある
  async choose() {
    this.device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true, optionalServices: this.services,
    });
    this.device.addEventListener('gattserverdisconnected', () => this.onDisconnect());
    this.log(`機器: ${this.device.name ?? '(名前なし)'}`);
  }

  async open() {
    const server = await withTimeout(this.device.gatt.connect(), 15000, 'Bluetooth接続');
    const services = await withTimeout(server.getPrimaryServices(), 15000, 'サービス検索');
    services.sort((a, b) => this.#rank(a) - this.#rank(b));
    this.candidates = [];
    for (const s of services) {
      const chars = await s.getCharacteristics().catch(() => []);
      for (const c of chars) {
        const on = ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'].filter((k) => c.properties[k]);
        this.log(`GATT ${s.uuid} / ${c.uuid} [${on.join(', ')}]`);
      }
      chars.sort((a, b) => known(a) - known(b)); // よくある組から試す
      const notify = chars.filter((c) => c.properties.notify || c.properties.indicate);
      const write = chars.filter((c) => c.properties.write || c.properties.writeWithoutResponse);
      for (const n of notify) for (const w of write) this.candidates.push({ n, w });
    }
    if (!this.candidates.length) throw new Error('通信できるサービスが見つかりません。診断ログを確認してください');
  }

  #rank(s) {
    const i = this.services.indexOf(full(s.uuid));
    return i < 0 ? 99 : i;
  }

  // 候補の組を1つ選んで受信を始める
  async use({ n, w }) {
    if (this.notify) this.notify.removeEventListener('characteristicvaluechanged', this.handler);
    const decoder = new TextDecoder('latin1');
    this.handler = (e) => this.onData(decoder.decode(e.target.value));
    this.notify = n;
    this.writer = w;
    n.addEventListener('characteristicvaluechanged', this.handler);
    await withTimeout(n.startNotifications(), 8000, '受信開始');
    this.log(`使用: 受信 ${n.uuid} / 送信 ${w.uuid}`);
  }

  async write(text) {
    const data = new TextEncoder().encode(text);
    for (let i = 0; i < data.length; i += 20) {
      const part = data.slice(i, i + 20);
      if (this.writer.properties.writeWithoutResponse && this.writer.writeValueWithoutResponse) {
        await this.writer.writeValueWithoutResponse(part);
      } else if (this.writer.properties.write && this.writer.writeValueWithResponse) {
        await this.writer.writeValueWithResponse(part);
      } else {
        await this.writer.writeValue(part);
      }
    }
  }

  close() {
    this.onDisconnect = () => {};
    if (this.device?.gatt.connected) this.device.gatt.disconnect();
  }
}
