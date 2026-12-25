// 共有画面を開き、「ファイルに保存」やOneDriveを選べるようにする。
// 共有を呼んでも何も起きないブラウザがあるので、別の方法も必ず一緒に出す。
// ui: { panel, text, link }、other: うまくいかないときの案内
let url = '';
export function shareFile(file, ui, other) {
  URL.revokeObjectURL(url);
  url = URL.createObjectURL(file);
  ui.link.href = url;
  ui.link.download = file.name;
  ui.panel.hidden = false;
  let able = false;
  try { able = navigator.canShare?.({ files: [file] }) ?? false; } catch { /* 非対応 */ }
  if (!able) {
    ui.text.textContent = `このブラウザは共有画面に対応していません。\n${other}`;
    return;
  }
  ui.text.textContent = `共有画面を開いています…\n出てこない場合は、${other}`;
  navigator.share({ files: [file] }).then(
    () => { ui.text.textContent = '共有画面での操作が終わりました。'; },
    (e) => {
      if (e.name === 'AbortError') ui.panel.hidden = true; // 共有画面を閉じただけ
      else ui.text.textContent = `共有画面を開けませんでした（${e.name}）。\n${other}`;
    },
  );
}
