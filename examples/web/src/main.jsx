import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, ArrowDownToLine, Check, Cpu, FileImage, Maximize2, Play, ScanLine,
  ShieldCheck, SlidersHorizontal, Upload, Waves, X,
} from 'lucide-react';
import { capacity } from '@watermark/core';
import sample from '../../../originBig.png?url';
import { decode, effects, encode, errors } from './experiment.js';
import './style.css';

const ms = n => `${n.toFixed(1)} ms`;
const size = blob => `${(blob.size / 1048576).toFixed(2)} MB`;
const engines = { wasm: 'WASM', js: 'JS' };
const stages = {
  init: '引擎初始化', draw: '解码与绘制', read: '读取 RGBA',
  core: '水印计算', write: '写回画布', png: '编码 PNG',
};

function useBlobURL(blob) {
  const [url, set] = useState('');
  useEffect(() => {
    if (!blob) return;
    const next = URL.createObjectURL(blob);
    set(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return blob ? url : '';
}

function Tabs({ choices, value, onChange, disabled }) {
  return <div className="tabs">{Object.entries(choices).map(([id, label]) =>
    <button key={id} disabled={disabled} aria-pressed={value === id} onClick={() => onChange(id)}>{label}</button>
  )}</div>;
}

function Result({ result, reference }) {
  if (!result) return null;
  const { bits, engine, times } = result;
  const count = reference ? errors(reference, bits) : null;
  return <section className="result">
    <div className="line">
      <strong className={count ? 'bad' : 'good'}>
        {count === null ? '提取结果 · 未验证' : count ? '回读有误' : <><Check /> 完整还原</>}
      </strong>
      <small>{engines[engine]} · 提取 {ms(times.extract)}</small>
    </div>
    <output>{decode(bits)}</output>
    {reference && <small>误码 {count} / {bits.length} bit · BER {(count / bits.length * 100).toFixed(2)}%</small>}
    <details><summary>查看原始 bit</summary><code>{bits.join('')}</code></details>
  </section>;
}

function Timing({ runs }) {
  const [run] = runs;
  return <article>
    <h2><Activity /> 生成耗时 <small>含 Worker 通信，不含回读</small></h2>
    {runs.map(item => <div key={item.key} className="comparison line">
      <div>{item.key}<small>{item.size} · {item.quality || '未验证'}</small></div>
      <b>{ms(item.total)}</b>
    </div>)}
    {run ? <>
      {Object.entries(stages).map(([key, name]) => <div className="stage" key={key}>
        {name}<div><i style={{ width: `${100 * run.times[key] / run.total}%` }} /></div>
        <span>{ms(run.times[key])}</span>
      </div>)}
      <p>分段为最近一次生成，水印计算包含分片通信。每种配置只保留最近一次。</p>
    </> : <p>保持图片和水印内容不变，切换参数后再次生成，即可对照时间、体积和画质。</p>}
  </article>;
}

function Lab() {
  const [input, setInput] = useState(null);
  const [mode, setMode] = useState('embed');
  const [engine, setEngine] = useState('js');
  const [parallel, setParallel] = useState('auto');
  const [png, setPng] = useState('standard');
  const [text, setText] = useState('Sherry Watermark');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [marked, setMarked] = useState(null);
  const [clean, setClean] = useState(null);
  const [test, setTest] = useState(null);
  const [view, setView] = useState('source');
  const [runs, setRuns] = useState([]);
  const [effect, setEffect] = useState({ type: 'jpeg', value: 75 });
  const file = useRef(null);
  const worker = useRef(null);
  const loadId = useRef(0);
  const embed = mode === 'embed';
  const bits = encode(text);
  const n = bits.length;
  const capacityBits = input ? capacity(input.width, input.height) : 0;
  const valid = embed ? n > 0 && n <= capacityBits : !!input;
  const shown = { source: input?.blob, marked, test: test?.disturbed }[view];
  const url = useBlobURL(shown);
  const selected = effects[effect.type];

  function reset(keepRuns = false) {
    setError('');
    setView('source');
    setClean(null);
    setTest(null);
    setMarked(null);
    if (!keepRuns) setRuns([]);
  }

  async function open(blob) {
    if (busy) return;
    const id = ++loadId.current;
    reset();
    setInput(null);
    try {
      if (!blob) {
        const response = await fetch(sample);
        if (!response.ok) throw new Error();
        blob = await response.blob();
      }
      const bitmap = await createImageBitmap(blob);
      if (id === loadId.current) {
        setInput({ blob, name: blob.name || 'originBig.png', width: bitmap.width, height: bitmap.height });
      }
      bitmap.close();
    } catch {
      if (id === loadId.current) setError('无法读取图片，请选择可解码的 PNG、JPEG 或 WebP 文件。');
    }
  }

  useEffect(() => {
    open();
    return () => { loadId.current++; worker.current?.terminate(); };
  }, []);

  function stop(message = '') {
    worker.current?.terminate();
    worker.current = null;
    setBusy('');
    setError(message);
  }

  function run(action) {
    const attack = action === 'disturb';
    if (busy || !valid || (attack && !marked)) return;
    if (!attack) reset(true);
    else { setView('marked'); setTest(null); setError(''); }
    setBusy(attack ? '干扰并提取中' : embed ? '正在生成 PNG' : '提取中');
    const start = performance.now();
    try {
      worker.current ??= new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      const thread = worker.current;
      thread.onerror = event => stop(event.message || 'Worker 启动失败，请检查浏览器支持情况');
      thread.onmessage = ({ data }) => {
        if (thread !== worker.current) return;
        if (data.phase === 'error') return stop(data.message);
        if (data.phase === 'generated') {
          const total = performance.now() - start;
          const key = `${engines[engine]} · ${data.count} 线程 · ${png === 'fast' ? '快速' : '标准'}`;
          const record = { key, total, times: data.times, size: size(data.blob) };
          setRuns(prev => [record, ...prev.filter(item => item.key !== key)]);
          setMarked(data.blob);
          setView('marked');
          setBusy('正在回读 PNG');
          return;
        }
        if (attack) {
          setTest({ ...data, engine, effect });
          setView('test');
        } else {
          setClean({ ...data, engine });
          if (data.metrics) {
            const quality = `${data.metrics.psnr.toFixed(2)} dB · ${errors(bits, data.bits)} 位误码`;
            setRuns(([latest, ...others]) => [{ ...latest, quality }, ...others]);
          }
        }
        setBusy('');
      };
      thread.postMessage({ action, engine, source: attack ? marked : input.blob,
        bits: action === 'embed' ? bits : undefined, effect,
        parallel: parallel === 'auto', fast: png === 'fast' });
    } catch (e) { stop(e.message); }
  }

  return <>
    <header><div className="wrap line">
      <h1><span><Waves /></span>盲水印实验室</h1>
      <div className="line"><small>二维 Haar &nbsp;/&nbsp; 4×4 SVD</small><strong className="local"><ShieldCheck /> 本地处理</strong></div>
    </div></header>
    <main className="wrap">
      <div className="column">
        <article className="preview" onDragOver={e => e.preventDefault()}
          onDrop={e => { e.preventDefault(); if (e.dataTransfer.files[0]) open(e.dataTransfer.files[0]); }}>
          <div className="line tools">
            <h2><FileImage />{input?.name || '图片预览'}</h2>
            <input hidden type="file" ref={file} accept="image/png,image/jpeg,image/webp"
              onChange={e => { if (e.target.files[0]) open(e.target.files[0]); e.target.value = ''; }} />
            {input?.blob.name && <button disabled={!!busy} onClick={() => open()}>示例大图</button>}
            <button className="outline" disabled={!!busy} onClick={() => file.current.click()}><Upload /> 更换图片</button>
          </div>
          <div className="image">
            {url ? <img src={url} alt={{ source: '输入原图', marked: '水印图', test: '干扰图' }[view]} /> : '拖放图片到这里'}
            {url && <a href={url} className="expand" target="_blank" rel="noreferrer" title="新窗口查看原尺寸"><Maximize2 /></a>}
          </div>
          <div className="line">
            <Tabs value={view} onChange={setView} choices={{ source: '原图', ...(marked && { marked: '水印图' }), ...(test && { test: '干扰图' }) }} />
            {shown && <small>{input.width} × {input.height} · {size(shown)}</small>}
            {view !== 'source' && <a className="link" href={url} download={`${view}.${shown.type === 'image/jpeg' ? 'jpg' : 'png'}`}><ArrowDownToLine /> 下载</a>}
          </div>
          {clean?.metrics && <div className="metrics">
            <span>水印图 PSNR <b>{clean.metrics.psnr.toFixed(2)} dB</b></span>
            <span>像素改动 <b>{clean.metrics.coverage.toFixed(2)}%</b></span>
            <span>PNG 回读 <b>{ms(clean.times.decode + clean.times.extract)}</b></span>
          </div>}
        </article>
        {embed && <article className="effects">
          <h2><SlidersHorizontal /> 干扰测试 <small>每次从无干扰的水印 PNG 开始</small></h2>
          <div className="options">
            {Object.entries(effects).map(([type, opt]) =>
              <button key={type} disabled={!!busy} aria-pressed={type === effect.type}
                onClick={() => setEffect({ type, value: opt.initial })}>{opt.name}</button>)}
          </div>
          <div className="line adjust">
            <label htmlFor="level">{selected.label} <b>{effect.value}{selected.unit}</b></label>
            <input id="level" type="range" disabled={!!busy} min={selected.min} max={selected.max} value={effect.value}
              onChange={e => setEffect({ ...effect, value: +e.target.value })} />
            <button className="outline" disabled={!marked || !!busy} onClick={() => run('disturb')}><ScanLine /> 干扰并提取</button>
          </div>
          {!marked && <p>生成水印图后即可测试。</p>}
          {test && <>
            <p>上次测试：{effects[test.effect.type].name} {test.effect.value}{effects[test.effect.type].unit} · 干扰处理 {ms(test.times.disturb)}</p>
            <Result result={test} reference={bits} />
          </>}
        </article>}
      </div>
      <div className="column">
        <article className="settings">
          <h2><Cpu /> 实验设置</h2>
          <Tabs value={mode} disabled={!!busy} choices={{ embed: '嵌入并验证', extract: '仅提取' }}
            onChange={id => { if (mode !== id) { reset(); setMode(id); } }} />
          <div className="controls">
            <div><div className="label">执行引擎</div>
              <Tabs value={engine} onChange={setEngine} disabled={!!busy} choices={{ js: 'JS', wasm: 'WASM' }} /></div>
            {embed && <>
              <div><div className="label">写入 Worker</div>
                <Tabs value={parallel} onChange={setParallel} disabled={!!busy} choices={{ auto: '自动', single: '单个' }} /></div>
              <div><div className="label">PNG 输出</div>
                <Tabs value={png} onChange={setPng} disabled={!!busy} choices={{ standard: '标准', fast: '快速' }} /></div>
            </>}
          </div>
          {embed && png === 'fast' && <p>快速 PNG 不压缩像素，文件更大，仍为无损格式。</p>}
          {embed ? <>
            <label className="label line" htmlFor="payload">水印内容 <small>UTF-8 · {n} bit</small></label>
            <textarea id="payload" rows="2" maxLength={16384} disabled={!!busy} value={text}
              onChange={e => { reset(); setText(e.target.value); }} />
          </> : <p>提取只需选择图片。长度由水印图自己恢复。没有水印或长度头损坏时会报错，不能据此判定版权归属。</p>}
          {input && embed && <p className={!valid ? 'bad' : ''}>容量 {capacityBits.toLocaleString()} bit
            {valid ? ` · 当前 ${n.toLocaleString()} bit` : capacityBits ? ' · 内容过长' : ' · 图片太小，无法写入长度头'}</p>}
          {input && !embed && <p>请选择写入后的水印图，或经过干扰后的版本。</p>}
          {busy ? <button className="primary" onClick={() => stop()}><X /> {busy} · 取消</button> :
            <button className="primary" disabled={!valid} onClick={() => run(mode)}><Play /> {embed ? '生成并验证水印' : '提取水印'}</button>}
          {error && <p role="alert" className="bad">{error}</p>}
          <Result result={clean} reference={embed ? bits : null} />
        </article>
        {embed && <Timing runs={runs} />}
      </div>
    </main>
  </>;
}

createRoot(document.getElementById('root')).render(<Lab />);
