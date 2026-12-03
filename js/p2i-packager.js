/* p2i-packager.js ── 出力計画（PNG / ZIP 構成・ファイル名）と生成・保存
 * ZIP 構成は Strategy として定義し、追加時は ZIP_LAYOUTS に1エントリ足すだけで済む（開放閉鎖）。
 */
(function (global) {
  'use strict';

  const P2I = global.P2I;
  const { Util, CONST } = P2I;

  /** ZIP 内のパス命名戦略 */
  const ZIP_LAYOUTS = {
    [CONST.ZIP_MODE.FOLDER]: {
      label: 'フォルダ分け',
      icon: 'fa-folder-tree',
      example: 'A/A_p001.png',
      path: (base, pad) => `${base}/${base}_p${pad}.png`,
    },
    [CONST.ZIP_MODE.FLAT]: {
      label: 'フラット',
      icon: 'fa-layer-group',
      example: 'A_p001.png',
      path: (base, pad) => `${base}_p${pad}.png`,
    },
  };

  /** 同名 PDF が複数あっても衝突しないベース名を割り当てる（"名前 (2)"） */
  function assignUniqueBases(jobs) {
    const used = new Map();
    const result = new Map();
    jobs.forEach(job => {
      const key = job.base.toLowerCase();
      const n = (used.get(key) || 0) + 1;
      used.set(key, n);
      result.set(job.id, n === 1 ? job.base : `${job.base} (${n})`);
    });
    return result;
  }

  class OutputPackager {
    constructor(JSZip) { this._JSZip = JSZip; }

    /**
     * 出力の概要（ラベル表示用）。Blob は生成しない。
     * @returns {{kind:'none'|'png'|'zip', fileCount:number, pageCount:number, singleName:string}}
     */
    summarize(jobs) {
      const valid = jobs.filter(j => j.pages.length > 0);
      const pageCount = valid.reduce((s, j) => s + j.pages.length, 0);
      if (!pageCount) return { kind: 'none', fileCount: 0, pageCount: 0, singleName: '' };
      const kind = (valid.length === 1 && pageCount === 1) ? 'png' : 'zip';
      const singleName = valid.length === 1 ? `${valid[0].base}.${kind}` : '';
      return { kind, fileCount: valid.length, pageCount, singleName };
    }

    /** 出力 Blob とファイル名を生成 */
    async build(jobs, mode) {
      const valid = jobs.filter(j => j.pages.length > 0);
      const info = this.summarize(valid);
      if (info.kind === 'none') return null;

      if (info.kind === 'png') {
        return { blob: valid[0].pages[0].blob, filename: info.singleName };
      }

      const layout = ZIP_LAYOUTS[mode] || ZIP_LAYOUTS[CONST.ZIP_MODE.FOLDER];
      const bases = assignUniqueBases(valid);
      const zip = new this._JSZip();

      valid.forEach(job => {
        const base = bases.get(job.id);
        const digits = Math.max(3, String(job.numPages).length);
        job.pages.forEach(({ pageNum, blob }) => {
          zip.file(layout.path(base, String(pageNum).padStart(digits, '0')), blob);
        });
      });

      // PNG は既圧縮のため STORE で速度優先
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      const filename = valid.length === 1
        ? `${bases.get(valid[0].id)}.zip`
        : `pdf2img_${Util.timestamp()}.zip`;
      return { blob, filename };
    }
  }

  /** ブラウザ既定のダウンロード先へ保存 */
  const Downloader = Object.freeze({
    save(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    },
  });

  P2I.ZIP_LAYOUTS = ZIP_LAYOUTS;
  P2I.OutputPackager = OutputPackager;
  P2I.Downloader = Downloader;
})(window);
