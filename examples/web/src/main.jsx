import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, CheckCircle2, ChevronDown, Crop, Expand, Github, Grid2x2, ImageDown,
  Layers, Move3d, MoveHorizontal, Play, RotateCw, ScanLine, ShieldCheck, SlidersHorizontal, Square,
  Sun, Waves, X, XCircle, Blend, Dices, Eye, EyeOff,
} from 'lucide-react';
import { capacity } from '@watermark/core';
import { validPassword } from '../../../packages/blind-watermark/src/payload.ts';
import sample from '../../../tools/examplePic.jpeg?url';
import large from '../../../originBig.png?url';
import Preview from './Preview.jsx';
import { attackLabel, combos, comparisonView, decode, effects, encode, errors } from './experiment.js';
import './style.css';

const ms = n => `${n.toFixed(1)} ms`;
const size = blob => `${(blob.size / 1048576).toFixed(2)} MB`;
const engines = { wasm: 'WASM', js: 'JS' };
const stages = {
  init: '引擎初始化', draw: '解码与绘制', read: '读取 RGBA',
  core: '水印计算', write: '写回画布', png: '编码 PNG',
};

const icons = { crop: Crop, rotate: RotateCw, scale: Expand, stretch: MoveHorizontal, distort: Move3d, jpeg: ImageDown,
  light: Sun, mask: Square, mosaic: Grid2x2, blur: Blend, noise: Dices };

function Tabs({ choices, value, onChange, disabled }) {
  return <div className="tabs">{Object.entries(choices).map(([id, label]) =>
    <button key={id} disabled={disabled} aria-pressed={value === id} onClick={() => onChange(id)}>{label}</button>
  )}</div>;
}

function Result({ result, reference }) {
  if (!result) return null;
  const { bits, engine, times } = result;
  if (!times) return null;
  const count = bits && reference?.length === bits.length ? errors(reference, bits) : null;
  const failed = reference ? count !== 0 : !bits;
  const title = reference
    ? `${result.effect ? '干扰后' : '写入后'}${failed ? '还原失败' : '完整还原'}`
    : (failed ? '提取失败' : '提取成功');
  return <section className={failed ? 'result failed' : 'result'} role="status">
    <div className="line">
      <strong>{failed ? <XCircle /> : <CheckCircle2 />}{title}</strong>
      <small>{engines[engine]} · {result.effect && `干扰 ${ms(times.disturb)} · `}提取 {ms(times.extract)}</small>
    </div>
    {!failed && <div className="line decoded">
      <output>{decode(bits)}</output>
      <details><summary>{reference ? `误码 ${count} / ${bits.length} bit · BER 0%` : `${bits.length} bit`}</summary>
        <code>{bits.join('')}</code></details>
    </div>}
    {failed && <p>{result.effect ? '可下载干扰图检查，或减弱干扰后重试。' : '没有读到完整水印，请检查图片。'}</p>}
  </section>;
}

function Timing({ runs }) {
  const [run] = runs;
  return <article>
    <h2><Activity /> 生成耗时 <small>含 Worker 通信，不含回读</small></h2>
    {runs.map(item => <div key={item.key} className="comparison line">
      <div>{item.key}<small>{item.size}{item.quality && ` · ${item.quality}`}</small></div>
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
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [marked, setMarked] = useState(null);
  const [clean, setClean] = useState(null);
  const [test, setTest] = useState(null);
  const [view, setView] = useState('source');
  const [runs, setRuns] = useState([]);
  const [effect, setEffect] = useState({ type: 'mosaic', value: effects.mosaic.initial });
  const [combo, setCombo] = useState('');
  const preview = useRef(null);
  const worker = useRef(null);
  const loadId = useRef(0);
  const embed = mode === 'embed';
  const bits = encode(text);
  const n = bits.length;
  const capacityBits = input ? capacity(input.width, input.height) : 0;
  const validPayload = n > 0 && n <= capacityBits;
  const validCode = !password || validPassword(password);
  const valid = validCode && (embed ? validPayload : !!input);
  const showTest = test && ['test', 'wipe', 'pair'].includes(view);
  const attack = combo ? { type: 'combo', id: combo } : effect;
  const selected = effects[effect.type];
  const changed = test && (test.effect.type !== attack.type || test.effect.id !== attack.id ||
    test.effect.value !== attack.value);

  function reset(keepRuns = false) {
    setError('');
    setView('source');
    setClean(null);
    setTest(null);
    setMarked(null);
    setCombo('');
    if (!keepRuns) setRuns([]);
  }

  async function open(file = 'small') {
    if (busy) return;
    const id = ++loadId.current;
    reset();
    setInput(null);
    try {
      const preset = typeof file === 'string' ? file : null;
      let blob = file;
      if (preset) {
        const response = await fetch(preset === 'large' ? large : sample);
        if (!response.ok) throw new Error();
        blob = await response.blob();
      }
      const bitmap = await createImageBitmap(blob);
      if (id === loadId.current) {
        setInput({ blob, sample: preset, name: blob.name || (preset === 'large' ? 'originBig.png' : 'examplePic.jpeg'),
          width: bitmap.width, height: bitmap.height });
      }
      bitmap.close();
    } catch {
      if (id === loadId.current) setError('无法读取图片，请使用支持 createImageBitmap 的浏览器并选择 PNG、JPEG 或 WebP 文件。');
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
    if (busy || !valid) return;
    const requestedTest = action === 'disturb';
    let attacking = requestedTest && !!marked;
    let pngSource = marked;
    if (!attacking) reset(true);
    else setError('');
    setBusy(attacking ? '正在生成干扰图' : embed ? '正在生成 PNG' : '提取中');
    if (window.matchMedia('(max-width: 900px)').matches) preview.current.scrollIntoView({ block: 'start' });
    const start = performance.now();
    try {
      worker.current ??= new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      const thread = worker.current;
      const options = { engine, effect: attack, password: password || undefined };
      thread.onerror = event => stop(event.message || 'Worker 启动失败，请检查浏览器支持情况');
      thread.onmessage = ({ data }) => {
        if (thread !== worker.current) return;
        if (data.phase === 'error') return stop(data.message);
        if (data.phase === 'generated') {
          const total = performance.now() - start;
          const key = `${engines[engine]} · ${data.count} 线程 · ${png === 'fast' ? '快速' : '标准'}`;
          const record = { key, total, times: data.times, size: size(data.blob) };
          setRuns(prev => [record, ...prev.filter(item => item.key !== key)]);
          pngSource = data.blob;
          setMarked(data.blob);
          setView('marked');
          setBusy('正在回读 PNG');
          return;
        }
        if (data.phase === 'disturbed') {
          setTest({ ...data, engine, effect: attack });
          setView(comparisonView(attack));
          setBusy('正在从干扰图提取');
          return;
        }
        if (attacking) {
          setTest(current => ({ ...current, ...data }));
        } else {
          setClean({ ...data, engine });
          if (data.metrics) {
            const quality = `${data.metrics.psnr.toFixed(2)} dB · ${bits.length === data.bits?.length
              ? `${errors(bits, data.bits)} 位误码` : '还原失败'}`;
            setRuns(([latest, ...others]) => [{ ...latest, quality }, ...others]);
          }
          if (requestedTest && data.bits) {
            attacking = true;
            setBusy('正在生成干扰图');
            thread.postMessage({ ...options, action: 'disturb', source: pngSource });
            return;
          }
        }
        setBusy('');
      };
      thread.postMessage({ ...options, action: attacking ? 'disturb' : mode, source: attacking ? marked : input.blob,
        bits: !attacking && embed ? bits : undefined,
        parallel: parallel === 'auto', fast: png === 'fast' });
    } catch (e) { stop(e.message); }
  }

  return <>
    <header><div className="wrap line">
      <h1><span><Waves /></span>盲水印实验室 <small>v3.1</small></h1>
      <div className="line"><strong className="local"><ShieldCheck /> 图片仅在本地处理</strong>
        <a href="https://github.com/Sherryer/blind-watermark" target="_blank" rel="noreferrer"
          aria-label="GitHub 仓库"><Github /></a>
      </div>
    </div></header>
    <main className="wrap">
      <div className="viewer" ref={preview}>
        <Preview input={input} marked={marked} test={test} view={view} onView={setView} busy={!!busy} onFile={open}>
          {busy && <button className="progress" onClick={() => stop()}><X /> {busy} · 取消</button>}
          {error && <p role="alert" className="bad">{error}</p>}
          <Result result={showTest ? test : clean} reference={embed ? bits : null} />
          {showTest && <div className="metrics">
            <span>干扰方式 <b>{attackLabel(test.effect)}</b></span>
            <span>尺寸 <b>{input.width} × {input.height} → {test.width} × {test.height}</b></span>
            {test.effect.type === 'crop' && <span>保留面积 <b>{(test.width * test.height / input.width / input.height * 100).toFixed(1)}%</b></span>}
          </div>}
          {!showTest && clean?.metrics && <div className="metrics">
            <span>水印图 PSNR <b>{clean.metrics.psnr.toFixed(2)} dB</b></span>
            <span>像素改动 <b>{clean.metrics.coverage.toFixed(2)}%</b></span>
            <span>PNG 回读 <b>{ms(clean.times.decode + clean.times.extract)}</b></span>
          </div>}
        </Preview>
      </div>
      <aside className="column">
        <article className="settings">
          <Tabs value={mode} disabled={!!busy} choices={{ embed: '嵌入并验证', extract: '仅提取' }}
            onChange={id => { if (mode !== id) { reset(); setMode(id); } }} />
          {embed ? <>
            <label className="label line" htmlFor="payload">水印内容 <small>UTF-8 · {n / 8} / {capacityBits / 8} 字节</small></label>
            <textarea id="payload" rows="2" maxLength={256} disabled={!!busy} value={text}
              onChange={e => { reset(); setText(e.target.value); }} />
            {input && !validPayload && <p className="bad">{!capacityBits ? '图片短边至少 128 像素' : n ? '内容过长' : '请输入水印内容'}</p>}
          </> : <p>选择含 3.x 水印的图片。写入时设置了口令，请在下方输入相同口令。</p>}
          <label className="label line" htmlFor="password">混淆口令（可选）<small>4–8 位，区分大小写</small></label>
          <div className="passcode">
            <input id="password" type={visible ? 'text' : 'password'} value={password} disabled={!!busy}
              autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="英文字母或数字，留空不使用"
              aria-invalid={!validCode} aria-describedby="password-note"
              onChange={e => { reset(); setPassword(e.target.value); }} />
            <button aria-label={visible ? '隐藏口令' : '显示口令'} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </div>
          <p id="password-note" className={validCode ? '' : 'bad'} aria-live="polite">
            {!validCode ? '请输入 4–8 位英文字母或数字，或清空口令。' :
              embed && '仅遮挡原文，不加密，不占用水印容量。'}
          </p>
          <details className="advanced">
            <summary><SlidersHorizontal />高级设置 <small>{engines[engine]}{embed && ` · ${parallel === 'auto' ? '自动并行' : '单线程'} · ${png === 'fast' ? '快速' : '标准'} PNG`}</small><ChevronDown /></summary>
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
          </details>
          <button className="primary" disabled={!!busy || !valid} onClick={() => run(mode)}><Play /> {embed ? '生成并验证水印' : '提取水印'}</button>
        </article>
        {embed && <article className="effects">
          <h2><ScanLine /> 干扰测试</h2>
          <div className="options">
            {Object.entries(effects).map(([type, opt]) => {
              const Icon = icons[type];
              return <button key={type} disabled={!!busy} aria-pressed={!combo && type === effect.type}
                onClick={() => { setCombo(''); setEffect({ type, value: opt.initial }); }}><Icon />{opt.name}</button>;
            })}
          </div>
          {!combo && <div className="adjust">
            <label className="line" htmlFor="level">{selected.label} <b>{effect.value}{selected.unit}</b></label>
            <input id="level" type="range" disabled={!!busy} min={selected.min} max={selected.max} value={effect.value}
              onChange={e => setEffect({ ...effect, value: +e.target.value })} />
          </div>}
          <div className="combos">
            <div className="label">混合攻击</div>
            <div className="options combo-options">
              {Object.entries(combos).map(([id, item]) =>
                <button key={id} disabled={!!busy} aria-pressed={combo === id}
                  onClick={() => setCombo(id)}><Layers />{item.name}</button>)}
            </div>
          </div>
          <button className="primary attack" disabled={!!busy || !valid} onClick={() => run('disturb')}>
            <ScanLine />{marked ? '干扰并提取' : '一键生成并测试干扰'}
          </button>
          <p>{changed ? '参数已更改，重新测试后更新对比图。' : '每次从水印 PNG 开始，不叠加上次干扰。'}</p>
        </article>}
      </aside>
      {embed && <Timing runs={runs} />}
    </main>
  </>;
}

createRoot(document.getElementById('root')).render(<Lab />);
