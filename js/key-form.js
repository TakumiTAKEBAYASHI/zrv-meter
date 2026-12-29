// キーの入力欄（ルートと音声検索で共用）。貼り付けできない端末では手入力やQRコードになるので、文字と数を見せ、混ざった空白や改行は除く
import { keyFrom, readQr } from './qr.js';

const $ = (id) => document.getElementById(id);
// id: 要素の名前の頭、get/set: 保存、check: 使えるか確かめて結果の文を返す、refuse: 別のサービスのキーなら理由を返す（どこへも送らない）
export function keyForm(id, { get, set, check, refuse, empty }) {
  const field = $(`${id}-key`), show = $(`${id}-show`);
  const say = (text) => { $(`${id}-state`).textContent = text ?? (get() ? 'キーは設定済みです。' : empty); $(`${id}-forget`).hidden = !get(); };
  const typed = () => field.value.replace(/\s/g, '');
  const typing = () => { const n = typed().length; $(`${id}-count`).textContent = n ? `${n}文字` : ''; field.classList.toggle('masked', !show.checked); };
  field.oninput = show.onchange = typing;
  $(`${id}-forget`).onclick = () => { set(''); say('キーを消しました。'); };
  $(`${id}-form`).onsubmit = async (e) => {
    e.preventDefault();
    const key = typed(), wrong = key && refuse(key);
    if (!key) return;
    if (wrong) { say(wrong); return; }
    say('確かめています…');
    try {
      const text = await check(key);
      field.value = '';
      show.checked = false;
      typing();
      set(key);
      say(text);
    } catch (error) { say(`保存していません。${error.message}`); }
  };
  $(`${id}-qr`).onclick = () => $(`${id}-photo`).click();
  $(`${id}-photo`).onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    say('QRコードを読み取っています…');
    try {
      const text = await readQr(file), key = keyFrom(text);
      if (!key) return say(text ? 'キーのQRコードではないようです。' : 'QRコードが見つかりません。画面いっぱいに、まっすぐ撮り直してください。');
      field.value = key;
      typing();
      $(`${id}-form`).requestSubmit();
    } catch { say('画像を読み取れませんでした。もう一度撮ってください。'); }
  };
  say();
}
