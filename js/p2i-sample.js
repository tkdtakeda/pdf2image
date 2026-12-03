/* p2i-sample.js ── 動作確認用サンプルPDFの生成（外部ファイル不要）
 * 最小構成の PDF をテキストで組み立てる。パターン追加は SAMPLE_PATTERNS に1件足すだけ。
 */
(function (global) {
  'use strict';

  const P2I = global.P2I;

  const A4 = { w: 595, h: 842 };

  /** サンプルのパターン定義 */
  const SAMPLE_PATTERNS = [
    { name: 'sample_A4_1page.pdf',        size: A4,                     pages: 1, color: [0.12, 0.25, 0.69] },
    { name: 'sample_A4_3pages.pdf',       size: A4,                     pages: 3, color: [0.05, 0.55, 0.62] },
    { name: 'sample_Landscape_2pages.pdf', size: { w: A4.h, h: A4.w },  pages: 2, color: [0.85, 0.47, 0.02] },
  ];

  const esc = s => s.replace(/([\\()])/g, '\\$1');
  const rgb = c => c.map(v => v.toFixed(3)).join(' ');

  /** 1ページ分の描画命令 */
  function pageContent(pattern, pageNo) {
    const { w, h } = pattern.size;
    const lines = [];
    // 上部帯
    lines.push(`${rgb(pattern.color)} rg 0 ${h - 120} ${w} 120 re f`);
    // タイトル
    lines.push(`BT 1 1 1 rg /F1 28 Tf 40 ${h - 75} Td (${esc(pattern.name)}) Tj ET`);
    // ページ番号（大）
    lines.push(`BT ${rgb(pattern.color)} rg /F1 120 Tf ${w / 2 - 110} ${h / 2 - 40} Td (P.${pageNo}) Tj ET`);
    // 説明
    lines.push(`BT 0.25 0.3 0.4 rg /F1 14 Tf 40 ${h / 2 - 90} Td ` +
      `(Page ${pageNo} of ${pattern.pages}  /  ${w} x ${h} pt) Tj ET`);
    // 枠線
    lines.push(`0.8 0.84 0.9 RG 2 w 20 20 ${w - 40} ${h - 160} re S`);
    // 色見本タイル
    const tiles = [[0.12, 0.25, 0.69], [0.23, 0.51, 0.96], [0.05, 0.65, 0.91], [0.02, 0.59, 0.41], [0.85, 0.47, 0.02]];
    tiles.forEach((c, i) => lines.push(`${rgb(c)} rg ${40 + i * 70} 60 56 56 re f`));
    return lines.join('\n');
  }

  /** PDF 文字列を組み立てる（ASCII のみなので文字数 = バイト数） */
  function buildPdf(pattern) {
    const objs = [];                      // index = オブジェクト番号 - 1
    const add = body => { objs.push(body); return objs.length; };

    const catalogNo = add(null);          // 後で埋める
    const pagesNo = add(null);
    const fontNo = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

    const kids = [];
    for (let p = 1; p <= pattern.pages; p++) {
      const stream = pageContent(pattern, p);
      const contentNo = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      kids.push(add(
        `<< /Type /Page /Parent ${pagesNo} 0 R /MediaBox [0 0 ${pattern.size.w} ${pattern.size.h}] ` +
        `/Resources << /Font << /F1 ${fontNo} 0 R >> >> /Contents ${contentNo} 0 R >>`));
    }
    objs[catalogNo - 1] = `<< /Type /Catalog /Pages ${pagesNo} 0 R >>`;
    objs[pagesNo - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

    let out = '%PDF-1.4\n';
    const offsets = [];
    objs.forEach((body, i) => {
      offsets.push(out.length);
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xrefPos = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    offsets.forEach(o => { out += `${String(o).padStart(10, '0')} 00000 n \n`; });
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogNo} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    return out;
  }

  const SamplePdfFactory = Object.freeze({
    patterns: SAMPLE_PATTERNS,
    /** @returns {File[]} */
    createAll() {
      return SAMPLE_PATTERNS.map(p => new File([buildPdf(p)], p.name, { type: 'application/pdf' }));
    },
  });

  P2I.SamplePdfFactory = SamplePdfFactory;
})(window);
