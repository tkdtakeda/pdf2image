/* pdf2img.js ── PDF→PNG変換ツール ロジック */

(function () {
  'use strict';

  // ── PDF.js ───────────────────────────────────────────────────────────
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

  // ── State ─────────────────────────────────────────────────────────────
  let pdfDoc      = null;   // PDFDocumentProxy
  let srcName     = '';     // 元ファイル名
  let pageImages  = [];     // [{ dataUrl, pageNum }]
  let converting  = false;

  // ── DOM ───────────────────────────────────────────────────────────────
  const $ = id => document.getElementById(id);

  const dom = {
    dropZone:     $('dropZone'),
    fileInput:    $('fileInput'),
    statusBar:    $('statusBar'),
    sName:        $('sName'),
    sPages:       $('sPages'),
    badgeDone:    $('badgeDone'),
    btnReconv:    $('btnReconv'),
    progRow:      $('progRow'),
    progFill:     $('progFill'),
    progLbl:      $('progLbl'),
    prevWrap:     $('prevWrap'),
    prevStrip:    $('prevStrip'),
    prevCnt:      $('prevCnt'),
    dlArea:       $('dlArea'),
    dlBtn:        $('dlBtn'),
    dlLabel:      $('dlLabel'),
    dpiInput:     $('dpiInput'),
    estimateCard: $('estimateCard'),
    estimateBody: $('estimateBody'),
    helpModal:    $('helpModal'),
    helpBtn:      $('helpBtn'),
    helpClose:    $('helpClose'),
    settingsHdr:  $('settingsHdr'),
    settingsBody: $('settingsBody'),
    settingsChev: $('settingsChev'),
  };

  // ── Accessors ─────────────────────────────────────────────────────────
  /** 現在選択中の DPI 値を返す（範囲クランプ付き） */
  const getDPI  = () => Math.max(72, Math.min(1200, parseInt(dom.dpiInput.value, 10) || 600));

  /** 拡張子なしのベース名 */
  const getBase = () => srcName.replace(/\.pdf$/i, '');

  /** ms 待機するユーティリティ */
  const wait    = ms => new Promise(r => setTimeout(r, ms));

  // ── UI Helpers ────────────────────────────────────────────────────────
  function setProgress(pct, text) {
    dom.progFill.style.width = pct + '%';
    dom.progLbl.textContent  = text;
  }

  function resetWorkArea() {
    pageImages              = [];
    dom.prevStrip.innerHTML = '';
    dom.prevWrap.hidden     = true;
    dom.dlArea.hidden       = true;
    dom.badgeDone.hidden    = true;
    dom.btnReconv.hidden    = true;
    dom.progRow.hidden      = false;
  }

  function updateDlLabel() {
    const base = getBase();
    dom.dlLabel.textContent = pageImages.length === 1
      ? `${base}.png`
      : `${base}.zip  (${pageImages.length} 枚)`;
  }

  /** サムネイルを1枚プレビューストリップに追加する */
  function addThumb(dataUrl, pageNum) {
    const item = document.createElement('div');
    item.className = 'prev-item';

    const img = document.createElement('img');
    img.src     = dataUrl;
    img.loading = 'lazy';
    img.title   = `Page ${pageNum}`;

    const lbl = document.createElement('span');
    lbl.className   = 'prev-pg';
    lbl.textContent = `P.${pageNum}`;

    item.append(img, lbl);
    dom.prevStrip.appendChild(item);

    // 最初の1枚でプレビュー欄を表示
    if (dom.prevWrap.hidden) dom.prevWrap.hidden = false;
  }

  // ── PDF Loading ───────────────────────────────────────────────────────
  async function loadPDF(file) {
    if (converting) return;

    // ファイル種別チェック
    const name = file.name ?? '';
    if (!name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      alert('PDFファイルを選択してください。');
      return;
    }

    srcName = name || 'document.pdf';

    // ステータスバーを初期化
    dom.sName.textContent  = srcName;
    dom.sPages.textContent = '';
    dom.statusBar.hidden   = false;
    resetWorkArea();
    setProgress(0, 'PDFを読み込み中...');

    try {
      const buf  = await file.arrayBuffer();
      pdfDoc     = await pdfjsLib.getDocument({ data: buf }).promise;
      dom.sPages.textContent = `${pdfDoc.numPages} ページ`;
      refreshEstimate();
      await runConversion(/* autoDownload = */ true);
    } catch (err) {
      dom.progRow.hidden = true;
      const msg = err?.name === 'PasswordException'
        ? 'このPDFはパスワードで保護されています。'
        : 'PDFの読み込みに失敗しました。\n' + (err?.message ?? '');
      alert(msg);
    }
  }

  // ── Page Rendering ────────────────────────────────────────────────────
  /**
   * 指定ページを canvas に描画して PNG データURL を返す。
   * メモリ解放: canvas を 1×1 に縮小 + PDF.js page.cleanup()
   */
  async function renderPage(pdf, pageNum, scale) {
    const page = await pdf.getPage(pageNum);
    const vp   = page.getViewport({ scale });

    const cvs    = document.createElement('canvas');
    cvs.width    = Math.round(vp.width);
    cvs.height   = Math.round(vp.height);

    await page.render({ canvasContext: cvs.getContext('2d'), viewport: vp }).promise;
    const dataUrl = cvs.toDataURL('image/png');

    // GPU / メモリ解放
    cvs.width  = 1;
    cvs.height = 1;
    page.cleanup();

    return dataUrl;
  }

  // ── Conversion Pipeline ───────────────────────────────────────────────
  /**
   * 全ページを変換し、必要に応じてダウンロードをトリガーする。
   * @param {boolean} autoDownload - true = 完了後に自動ダウンロード
   */
  async function runConversion(autoDownload = false) {
    if (!pdfDoc || converting) return;
    converting = true;

    resetWorkArea();
    setProgress(0, `変換中 0 / ${pdfDoc.numPages} ページ`);

    const total = pdfDoc.numPages;
    const scale = getDPI() / 72;

    for (let i = 0; i < total; i++) {
      const pageNum = i + 1;
      try {
        const dataUrl = await renderPage(pdfDoc, pageNum, scale);
        pageImages.push({ dataUrl, pageNum });
        addThumb(dataUrl, pageNum);
        setProgress(((i + 1) / total * 100) | 0,
                    `変換中 ${i + 1} / ${total} ページ`);
      } catch (e) {
        console.warn(`Page ${pageNum} render failed`, e);
      }
    }

    // 完了アニメーション
    setProgress(100, `${pageImages.length} ページ変換完了`);
    await wait(420);

    dom.progRow.hidden   = true;
    dom.badgeDone.hidden = false;
    dom.prevCnt.textContent = `${pageImages.length} 枚`;
    updateDlLabel();
    dom.dlArea.hidden = false;
    converting        = false;

    if (autoDownload && pageImages.length > 0) triggerDownload();
  }

  // ── Download ──────────────────────────────────────────────────────────
  /**
   * 1ページ → PNG 直接ダウンロード
   * 複数ページ → JSZip で ZIP 化してダウンロード
   */
  async function triggerDownload() {
    if (!pageImages.length) return;

    const base = getBase();

    if (pageImages.length === 1) {
      fireAnchor(pageImages[0].dataUrl, `${base}.png`);
      return;
    }

    // ZIPダウンロード
    const savedLabel  = dom.dlLabel.textContent;
    dom.dlBtn.disabled      = true;
    dom.dlLabel.textContent = 'ZIP作成中...';

    const zip = new JSZip();
    const dir = zip.folder(base);

    pageImages.forEach(({ dataUrl, pageNum }) => {
      const b64 = dataUrl.split(',')[1];
      const pad = String(pageNum).padStart(3, '0');
      dir.file(`${base}_p${pad}.png`, b64, { base64: true });
    });

    const blob = await zip.generateAsync({
      type: 'blob',
      compression: 'STORE',   // PNG は既圧縮なので STORE で速度優先
    });

    const url = URL.createObjectURL(blob);
    fireAnchor(url, `${base}.zip`);
    setTimeout(() => URL.revokeObjectURL(url), 8000);

    dom.dlBtn.disabled      = false;
    dom.dlLabel.textContent = savedLabel;
  }

  /** <a> タグ経由でファイルをダウンロードする */
  function fireAnchor(href, filename) {
    const a = Object.assign(document.createElement('a'), { href, download: filename });
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  // ── Estimate ──────────────────────────────────────────────────────────
  /** 1ページ目のサイズと概算ファイルサイズを計算してサイドパネルに表示 */
  async function refreshEstimate() {
    if (!pdfDoc) return;

    try {
      const scale = getDPI() / 72;
      const page  = await pdfDoc.getPage(1);
      const vp    = page.getViewport({ scale });
      const w     = Math.round(vp.width);
      const h     = Math.round(vp.height);

      // PNG の概算: 1.2 bytes/pixel（圧縮後のざっくり見積もり）
      const mbPer = (w * h * 1.2 / 1024 / 1024).toFixed(1);

      dom.estimateBody.innerHTML =
        eRow('1ページサイズ', `${w} × ${h} px`) +
        eRow('概算/ページ',   `≈ ${mbPer} MB`)  +
        eRow('総ページ数',    `${pdfDoc.numPages} ページ`);

      dom.estimateCard.hidden = false;
    } catch (_) { /* PDF未読込みなど無害なエラーは無視 */ }
  }

  const eRow = (label, val) =>
    `<div class="est-row"><span>${label}</span><span class="est-val">${val}</span></div>`;

  // ── Settings Panel ────────────────────────────────────────────────────
  /** DPI プリセットボタンとカスタム入力を同期して更新する */
  function applyDPI(newDpi) {
    dom.dpiInput.value = newDpi;
    document.querySelectorAll('.dpi-btn').forEach(b => {
      b.classList.toggle('active', parseInt(b.dataset.dpi, 10) === newDpi);
    });
    refreshEstimate();
    if (pageImages.length > 0) dom.btnReconv.hidden = false;
  }

  function toggleSettings() {
    const willOpen = !dom.settingsHdr.classList.contains('open');
    dom.settingsHdr.classList.toggle('open', willOpen);
    dom.settingsBody.classList.toggle('collapsed', !willOpen);
  }

  // ── Event Wiring ──────────────────────────────────────────────────────

  // ── ドロップゾーン ──
  dom.dropZone.addEventListener('click', () => dom.fileInput.click());

  dom.dropZone.addEventListener('dragover', e => {
    e.preventDefault();
    dom.dropZone.classList.add('over');
  });

  dom.dropZone.addEventListener('dragleave', e => {
    // 子要素への移動では反応しない
    if (!dom.dropZone.contains(e.relatedTarget)) {
      dom.dropZone.classList.remove('over');
    }
  });

  dom.dropZone.addEventListener('drop', e => {
    e.preventDefault();
    dom.dropZone.classList.remove('over');
    const f = e.dataTransfer.files[0];
    if (f) loadPDF(f);
  });

  // ── ファイル入力 ──
  dom.fileInput.addEventListener('change', () => {
    if (dom.fileInput.files[0]) loadPDF(dom.fileInput.files[0]);
    dom.fileInput.value = '';  // 同ファイルの再選択を可能にする
  });

  // ── Ctrl+V ──
  document.addEventListener('paste', e => {
    for (const item of (e.clipboardData?.items ?? [])) {
      if (item.kind !== 'file') continue;
      const f = item.getAsFile();
      if (!f) continue;
      if (item.type === 'application/pdf' || f.name?.toLowerCase().endsWith('.pdf')) {
        loadPDF(f);
        return;
      }
    }
  });

  // ── DPI プリセットボタン ──
  document.querySelectorAll('.dpi-btn').forEach(btn => {
    btn.addEventListener('click', () => applyDPI(parseInt(btn.dataset.dpi, 10)));
  });

  // ── DPI カスタム入力 ──
  dom.dpiInput.addEventListener('change', () => applyDPI(getDPI()));

  // ── 各アクションボタン ──
  dom.dlBtn.addEventListener('click', triggerDownload);
  dom.btnReconv.addEventListener('click', () => runConversion(false));
  dom.settingsHdr.addEventListener('click', toggleSettings);

  // ── ヘルプモーダル ──
  dom.helpBtn.addEventListener('click',  () => { dom.helpModal.hidden = false; });
  dom.helpClose.addEventListener('click', () => { dom.helpModal.hidden = true; });
  dom.helpModal.addEventListener('click', e => {
    if (e.target === dom.helpModal) dom.helpModal.hidden = true;
  });

  // ── Escape キーでモーダルを閉じる ──
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !dom.helpModal.hidden) dom.helpModal.hidden = true;
  });

})();
