import React, { useEffect, useState } from 'react';
import {
  ArrowDownToLine, ChevronsLeftRight, Columns2, FileImage, Image as ImageIcon,
  Maximize2, SplitSquareHorizontal, Upload,
} from 'lucide-react';
import { effects, previewBounds } from './experiment.js';
import './preview.css';

function useBlobURL(blob) {
  const [resource, set] = useState(null);
  useEffect(() => {
    if (!blob) {
      set(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    set({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return blob && resource?.blob === blob ? resource.url : undefined;
}

function Pane({ frame, bounds, crop, side }) {
  const { width, height, label, url } = frame;
  const ratio = bounds.width / bounds.height;
  return <div className={`pane ${side}`}>
    <div className="plane">
      <div className="bounds" style={{ '--ratio': ratio }}>
        <div className="photo" style={{
          width: `${100 * width / bounds.width}%`, height: `${100 * height / bounds.height}%`,
        }}>
          <img src={url} alt={label} draggable={false} />
          {crop && <span className="crop-guide" style={{
            width: `${100 * crop.width / width}%`, height: `${100 * crop.height / height}%`,
          }} />}
        </div>
      </div>
    </div>
  </div>;
}

function ImageStage({ before, after, layout, crop }) {
  const [split, setSplit] = useState(50);
  const compare = layout !== 'single';
  const bounds = compare ? previewBounds(before, after) : after;
  return <div className={`stage-view ${layout}`} style={{ '--cut': `${split}%` }}>
    {compare && <Pane frame={before} bounds={bounds} side="before" crop={crop && layout === 'pair' && after} />}
    <Pane frame={after} bounds={bounds} side="after" />
    {compare && <span className="tag left">{before.label} <small>{before.width} × {before.height}</small></span>}
    <span className="tag right">{after.label} <small>{after.width} × {after.height}</small></span>
    {layout === 'wipe' && <>
      <span className="divider"><ChevronsLeftRight /></span>
      <input className="wipe-control" type="range" min="0" max="100" value={split}
        aria-label={`拖动对比${before.label}与${after.label}`} onChange={e => setSplit(Number(e.target.value))} />
    </>}
  </div>;
}

export default function Preview({ input, marked, test, view, onView, busy, onFile, children }) {
  const sourceURL = useBlobURL(input?.blob);
  const markedURL = useBlobURL(marked);
  const testURL = useBlobURL(test?.disturbed);
  const source = { ...input, url: sourceURL, label: '原图' };
  const clean = { ...input, blob: marked, url: markedURL, label: '水印图' };
  const effect = test && effects[test.effect.type];
  const attacked = test && { ...test, blob: test.disturbed, url: testURL,
    label: `${effect.name} ${test.effect.value}${effect.unit}` };
  const comparing = view === 'pair' || view === 'wipe';
  const before = test ? clean : source;
  const after = comparing ? attacked || clean : { source, marked: clean, test: attacked }[view];
  const ready = after?.url && (!comparing || before.url);
  const target = after === attacked ? 'disturbed' : 'marked';
  const choices = [['source', '原图', input], ['marked', '水印图', marked], ['test', '干扰图', test]];
  return <article className="preview" aria-label="图片对比" onDragOver={e => e.preventDefault()}
    onDrop={e => { e.preventDefault(); if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]); }}>
    <div className="line tools">
      <h2><FileImage /><span title={input?.name}>{input?.name || '图片预览'}</span></h2>
      <button disabled={busy} onClick={() => onFile(input?.sample === 'small' ? 'large' : 'small')}>
        <ImageIcon />{input?.sample === 'small' ? '示例大图' : '示例图片'}
      </button>
      <label className={`outline upload ${busy ? 'disabled' : ''}`}><Upload />更换图片
        <input type="file" disabled={busy} accept="image/png,image/jpeg,image/webp"
          onChange={e => { if (e.target.files[0]) onFile(e.target.files[0]); e.target.value = ''; }} />
      </label>
    </div>
    <div className="line views">
      <div className="view-tabs" role="group" aria-label="单图预览">
        {choices.map(([id, label, available]) => <button key={id} disabled={!available}
          aria-pressed={view === id} onClick={() => onView(id)}>{label}</button>)}
      </div>
      <div className="tabs" role="group" aria-label="对比方式">
        <button disabled={!marked} aria-pressed={view === 'pair'} onClick={() => onView('pair')}><Columns2 />并排</button>
        <button disabled={!marked} aria-pressed={view === 'wipe'} onClick={() => onView('wipe')}><SplitSquareHorizontal />滑动</button>
      </div>
    </div>
    {ready ? <ImageStage key={after.url} before={before} after={after}
      layout={comparing ? view : 'single'} crop={test?.effect.type === 'crop'} />
      : <div className="stage-view loading">加载图片中，也可拖放本地图片</div>}
    <div className="line image-meta">
      <small>{comparing ? view === 'wipe' ? '拖动分隔线对比' : '两图按相同比例显示' : '拖放可更换图片'}
        {after?.blob && ` · ${after.blob.type === 'image/jpeg' ? 'JPEG' : after.blob.type.split('/')[1]?.toUpperCase() || '图片'} ${(after.blob.size / 1048576).toFixed(2)} MB`}</small>
      {ready && <div className="line">
        <a href={after.url} target="_blank" rel="noreferrer"><Maximize2 />原尺寸</a>
        {view !== 'source' && <a className="link" href={after.url}
          download={`${target}.${after.blob.type === 'image/jpeg' ? 'jpg' : 'png'}`}>
          <ArrowDownToLine />下载{after === attacked ? '干扰图' : '水印图'}
        </a>}
      </div>}
    </div>
    {children}
  </article>;
}
