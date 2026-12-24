// Local, standalone report. Image paths and labels come from the fixture/engine allowlists.
export function report(meta, rows) {
  const tests = Object.keys(rows[0].tests);
  const labels = { dark: '亮度 ×0.9', light: '亮度 ×1.1', cover25: '遮挡 25%', mosaic25: '马赛克 25%' };
  const heads = tests.map(t => `<th>${labels[t] ?? t}</th>`).join('');
  const summary = [];
  for (const length of meta.lengths) {
    for (const engine of meta.engines) {
      const group = rows.filter(row => row.engine === engine && row.length === length);
      const mean = key => group.reduce((sum, row) => sum + row[key], 0) / group.length;
      const results = tests.map(t => {
        const count = group.filter(row => row.tests[t].ok).length;
        return `<td class="${count === group.length ? 'pass' : ''}">${count}/${group.length}</td>`;
      });
      summary.push(`<tr><th>${engine} · ${length} bit</th><td>${mean('psnr').toFixed(2)}</td>
        <td>${mean('ssim').toFixed(4)}</td>${results.join('')}</tr>`);
    }
  }
  const options = rows.filter(r => r.engine === meta.engines[0]).map(r =>
    `<option value="${r.image.split('/')[0]}" data-source="${r.name}">${r.name} · ${r.length} bit · 种子 ${r.seed}</option>`);
  const details = rows.map(r => `<tr><th>${r.name} · ${r.engine} · ${r.length} · ${r.seed}</th>
    <td>${r.psnr.toFixed(2)}</td><td>${r.ssim.toFixed(4)}</td><td>${r.peak}</td><td>${r.alphaChanges}</td>
    ${tests.map(t => `<td class="${r.tests[t].ok ? 'pass' : ''}">${r.tests[t].errors ?? `长度 ${r.tests[t].received}`}</td>`).join('')}</tr>`);
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>盲水印 · 基准对照</title><style>
body{margin:3vw auto;max-width:1440px;padding:0 3vw;background:#f8f9fa;color:#202735;font:14px/1.6 system-ui}
h1{font-size:25px}h2{font-size:18px;margin:28px 0 8px}p{color:#546174}section{overflow:auto}
table{width:100%;border-collapse:collapse;background:white;font-variant-numeric:tabular-nums}
td,th{padding:9px 12px;border-bottom:1px solid #e0e4e8;text-align:right;white-space:nowrap}
th{background:#edf1f5}th:first-child{text-align:left;position:sticky;left:0}.pass{color:#087455;background:#ecf8f2}
select{padding:6px;margin-right:16px}article{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:14px}
figure{margin:0}figure div{position:relative;isolation:isolate}img{display:block;width:100%}figcaption{padding:6px 0}
.diff .marked{position:absolute;inset:0;mix-blend-mode:difference}.diff figure:not(:first-child) div{filter:brightness(12)}
</style>
<h1>盲水印 · 一级二维 Haar / SVD 对照</h1>
<p>${meta.images.length} 个输入 · ${meta.side} × ${meta.side} · ${meta.pattern} · 种子 ${meta.seeds.join(', ')}
 · Node ${meta.node} · Sharp ${meta.sharp} · <a href="results.json">原始结果</a></p>
<h2>完整恢复次数 / 试验次数</h2>
<section><table><tr><th>算法 · 载荷</th><th>平均 PSNR (dB)</th><th>平均 SSIM</th>${heads}</tr>${summary.join('')}</table></section>
<p>仅当长度头校验通过且每一位均正确时计为成功。core / wasm 为 4×4（步长 32/18）。均测裸 bit。
画质比较写入后的 PNG 与原图，JPEG 为 4:2:0。各列独立处理，组合列除外。样本包含派生或合成图，比例不是总体成功率。</p>
<h2>对照原图和写入后的 PNG</h2>
<select aria-label="选择样本">${options.join('')}</select><label><input type="checkbox"> 显示差异 ×12（仅用于观察）</label>
<article><figure><figcaption>原图</figcaption><img alt="原图"></figure>
${meta.engines.map(e => `<figure><figcaption>${e}</figcaption><div><img alt="" hidden><img class="marked" alt="${e}"></div>
<a href="">打开原尺寸 PNG</a></figure>`).join('')}</article>
<h2>各样本的错误位数</h2>
<section><table><tr><th>图 · 算法 · bit · 种子</th><th>PSNR (dB)</th><th>SSIM</th><th>峰值偏差</th><th>Alpha 改动像素</th>${heads}</tr>${details.join('')}</table></section>
<script>
const pick=document.querySelector('select'), diff=document.querySelector('input'), area=document.querySelector('article');
function render(){
  const source=pick.selectedOptions[0].dataset.source+'.png';
  area.classList.toggle('diff',diff.checked);
  area.querySelector('img').src=source;
  for(const img of area.querySelectorAll('.marked')){
    img.previousElementSibling.style.display=diff.checked?'block':'none';
    img.previousElementSibling.src=source;
    img.src=pick.value+'/'+img.alt+'.png';
    img.closest('figure').querySelector('a').href=img.src;
  }
}
pick.onchange=diff.onchange=render;render();
</script></html>`;
}
