/* p2i-renderer.js ── PDF 読み込み・ページ描画（PDF.js ラッパー）
 * 責務: PDF → PNG Blob + サムネイル の変換のみ。UI・キュー制御は持たない。
 */
(function (global) {
  'use strict';

  const P2I = global.P2I;

  class PdfRenderer {
    /**
     * @param {object} pdfjsLib  PDF.js ライブラリ
     * @param {string} workerSrc PDF.js worker の URL
     */
    constructor(pdfjsLib, workerSrc) {
      this._lib = pdfjsLib;
      this._lib.GlobalWorkerOptions.workerSrc = workerSrc;
    }

    /** File から PDFDocumentProxy を開く（呼び出し側で destroy すること） */
    async open(file) {
      const data = await file.arrayBuffer();
      return this._lib.getDocument({ data }).promise;
    }

    /** 1ページ目のサイズ（pt = 1/72 inch）を取得 */
    async measureFirstPage(doc) {
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale: 1 });
      page.cleanup();
      return { width: vp.width, height: vp.height };
    }

    /**
     * 指定ページを描画し PNG Blob とサムネイル dataURL を返す。
     * DataURL ではなく Blob を返すことで、多ファイル時のメモリ消費（Base64 で約1.33倍）を抑える。
     */
    async renderPage(doc, pageNum, scale, thumbWidth) {
      const page = await doc.getPage(pageNum);
      const vp = page.getViewport({ scale });

      const cvs = document.createElement('canvas');
      cvs.width = Math.round(vp.width);
      cvs.height = Math.round(vp.height);
      const ctx = cvs.getContext('2d');
      // 透過 PDF でも背景が黒くならないよう白で塗る
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cvs.width, cvs.height);

      try {
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const blob = await PdfRenderer._toBlob(cvs);
        const thumbUrl = PdfRenderer._thumb(cvs, thumbWidth);
        return { blob, thumbUrl, width: cvs.width, height: cvs.height };
      } finally {
        // GPU / メモリ解放
        cvs.width = 1;
        cvs.height = 1;
        page.cleanup();
      }
    }

    static _toBlob(cvs) {
      return new Promise((resolve, reject) => {
        cvs.toBlob(b => (b ? resolve(b)
          : reject(new Error('画像の生成に失敗しました（解像度が大きすぎる可能性があります）'))), 'image/png');
      });
    }

    static _thumb(src, width) {
      const ratio = width / src.width;
      const t = document.createElement('canvas');
      t.width = width;
      t.height = Math.max(1, Math.round(src.height * ratio));
      t.getContext('2d').drawImage(src, 0, 0, t.width, t.height);
      const url = t.toDataURL('image/jpeg', 0.8);
      t.width = t.height = 1;
      return url;
    }
  }

  /** PDF.js の例外を利用者向けメッセージに変換 */
  PdfRenderer.describeError = err => {
    if (err && err.name === 'PasswordException') return 'パスワード保護されているため変換できません';
    if (err && err.name === 'InvalidPDFException') return 'PDFとして読み込めません（破損の可能性）';
    return (err && err.message) || '読み込みに失敗しました';
  };

  P2I.PdfRenderer = PdfRenderer;
})(window);
