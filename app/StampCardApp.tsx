"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import jsQR from "jsqr";

type Stamp = { x: number; y: number; date: string };
type PageState = { id: string; stamps: Stamp[] };
type RestoredCard = { page: number; id: string; name: string; stamps: Stamp[] };
type PageConfig = { src: string; height: number; capacity: number; label: string; nameYs: number[]; zones: Array<[number, number]> };

const CARD_WIDTH = 1170;
const MAX_STAMPS = 100;
const EPOCH = Date.UTC(2020, 0, 1);
const NAME_LEFT = 400;
const NAME_RIGHT = 850;
const NAME_MAX_WIDTH = NAME_RIGHT - NAME_LEFT;
const QR_SIZE = 240;
const FOOTER_HEIGHT = 300;
const ADMIN_KEY_HASH = "56f18467e179ef65f5464e84c0c39373285a7b2d3b06454c540f52829f597171";

const PAGES: PageConfig[] = [
  { src: "card-page-1.png?v=20260808-2", height: 1401, capacity: 10, label: "No.1", nameYs: [818], zones: [[0.62, 0.89]] },
  { src: "card-page-2.png", height: 1364, capacity: 20, label: "No.2–3", nameYs: [106, 800], zones: [[0.12, 0.39], [0.62, 0.89]] },
  { src: "card-page-3.png", height: 1371, capacity: 20, label: "No.4–5", nameYs: [112, 806], zones: [[0.12, 0.39], [0.62, 0.89]] },
  { src: "card-page-4.png", height: 1389, capacity: 20, label: "No.6–7", nameYs: [121, 814], zones: [[0.12, 0.4], [0.62, 0.89]] },
  { src: "card-page-5.png", height: 1385, capacity: 20, label: "No.8–9", nameYs: [111, 807], zones: [[0.12, 0.39], [0.62, 0.89]] },
  { src: "card-page-6.png", height: 1395, capacity: 10, label: "No.10・特典", nameYs: [123, 824], zones: [[0.12, 0.42]] },
];

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

function filenameTimestamp(date = new Date()) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  const sec = String(date.getSeconds()).padStart(2, "0");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${yyyy}${mm}${dd}-${hh}${min}${sec}-${ms}`;
}

function safeFilenamePart(value: string) {
  const cleaned = value.normalize("NFKC").replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, "-").replace(/[. ]+$/g, "").slice(0, 24);
  return cleaned || "お名前なし";
}

function exportFilename(name: string, page: number) {
  return `スタンプカード_${safeFilenamePart(name)}_${page + 1}枚目_${filenameTimestamp()}.png`;
}

function prefersMobileShare() {
  const userAgent = navigator.userAgent;
  return /Android|iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && navigator.maxTouchPoints > 1);
}

function createCardId() { return crypto.getRandomValues(new Uint32Array(1))[0].toString(36).padStart(7, "0"); }
function createBlankPages() { return PAGES.map(() => ({ id: createCardId(), stamps: [] })); }

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function shortDate(date: string) {
  const [, month, day] = date.split("-");
  return `${Number(month)}/${Number(day)}`;
}

function bytesToBase64Url(bytes: Uint8Array) {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(encoded: string) {
  if (!encoded) return new Uint8Array();
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeName(name: string) { return bytesToBase64Url(new TextEncoder().encode(name.trim())); }
function decodeName(encoded: string) { return new TextDecoder().decode(base64UrlToBytes(encoded)); }

function encodeStamps(stamps: Stamp[]) {
  const bytes = new Uint8Array(stamps.length * 4);
  const view = new DataView(bytes.buffer);
  stamps.forEach((stamp, index) => {
    const offset = index * 4;
    bytes[offset] = Math.round(stamp.x * 255);
    bytes[offset + 1] = Math.round(stamp.y * 255);
    const days = Math.max(0, Math.round((Date.parse(`${stamp.date}T00:00:00Z`) - EPOCH) / 86400000));
    view.setUint16(offset + 2, days, false);
  });
  return bytesToBase64Url(bytes);
}

function decodeStamps(encoded: string) {
  const bytes = base64UrlToBytes(encoded);
  if (bytes.length % 4 !== 0) throw new Error("スタンプデータが壊れています");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stamps: Stamp[] = [];
  for (let offset = 0; offset < bytes.length; offset += 4) {
    stamps.push({
      x: bytes[offset] / 255,
      y: bytes[offset + 1] / 255,
      date: new Date(EPOCH + view.getUint16(offset + 2, false) * 86400000).toISOString().slice(0, 10),
    });
  }
  return stamps;
}

function encodeState(page: number, state: PageState, name: string) {
  return `SC5|${page.toString(36)}|${state.id}|${encodeName(name)}|${encodeStamps(state.stamps)}`;
}

function decodeState(value: string): RestoredCard | null {
  const parts = value.split("|");
  if (parts[0] !== "SC5") return null;
  try {
    const page = parseInt(parts[1], 36);
    const id = parts[2];
    const name = decodeName(parts[3] ?? "").slice(0, 20);
    if (!id || !Number.isInteger(page) || page < 0 || page >= PAGES.length) return null;
    return { page, id, name, stamps: decodeStamps(parts[4] ?? "").slice(0, PAGES[page].capacity) };
  } catch { return null; }
}

function stampStyle(id: string, index: number) {
  let hash = 2166136261;
  const input = `${id}:${index}`;
  for (let i = 0; i < input.length; i += 1) { hash ^= input.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return { angle: ((hash >>> 0) % 1500) / 100 - 7.5, scale: 0.94 + (((hash >>> 8) % 1300) / 10000) };
}

function heartPath(ctx: CanvasRenderingContext2D, size: number) {
  ctx.beginPath();
  ctx.moveTo(0, size * 0.44);
  ctx.bezierCurveTo(-size * 0.12, size * 0.33, -size * 0.5, size * 0.08, -size * 0.5, -size * 0.16);
  ctx.bezierCurveTo(-size * 0.5, -size * 0.42, -size * 0.18, -size * 0.52, 0, -size * 0.27);
  ctx.bezierCurveTo(size * 0.18, -size * 0.52, size * 0.5, -size * 0.42, size * 0.5, -size * 0.16);
  ctx.bezierCurveTo(size * 0.5, size * 0.08, size * 0.12, size * 0.33, 0, size * 0.44);
  ctx.closePath();
}

function drawStamp(ctx: CanvasRenderingContext2D, state: PageState, stamp: Stamp, index: number, pageHeight: number) {
  const { angle, scale } = stampStyle(state.id, index);
  const size = 145 * scale;
  ctx.save();
  ctx.translate(stamp.x * CARD_WIDTH, stamp.y * pageHeight);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.shadowColor = "rgba(62, 36, 55, .22)";
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 4;
  heartPath(ctx, size);
  ctx.fillStyle = "#171318";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.fillStyle = "white";
  ctx.font = `700 ${Math.round(size * 0.21)}px "Yu Gothic", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(shortDate(stamp.date), 0, size * 0.05);
  ctx.restore();
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

async function loadNameFont() {
  try { await document.fonts?.load('400 54px "Yuji Syuku"'); }
  catch { /* Use the Japanese serif fallback when the web font is unavailable. */ }
}

function drawNameAt(ctx: CanvasRenderingContext2D, rawName: string, y: number) {
  const name = rawName.trim();
  if (!name) return;
  const family = '"Yuji Syuku", "Yu Mincho", "Hiragino Mincho ProN", "MS PMincho", serif';
  ctx.save();
  ctx.fillStyle = "#58404f";
  ctx.strokeStyle = "rgba(255, 255, 255, .78)";
  ctx.lineWidth = 5;
  ctx.lineJoin = "round";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.font = `400 54px ${family}`;
  if (ctx.measureText(name).width <= NAME_MAX_WIDTH) {
    ctx.strokeText(name, NAME_RIGHT, y);
    ctx.fillText(name, NAME_RIGHT, y);
  } else {
    const characters = Array.from(name);
    const breakAt = Math.ceil(characters.length / 2);
    const lines = [characters.slice(0, breakAt).join(""), characters.slice(breakAt).join("")];
    let fontSize = 39;
    do {
      ctx.font = `400 ${fontSize}px ${family}`;
      if (lines.every((line) => ctx.measureText(line).width <= NAME_MAX_WIDTH)) break;
      fontSize -= 1;
    } while (fontSize > 34);
    ctx.strokeText(lines[0], NAME_RIGHT, y - 21, NAME_MAX_WIDTH);
    ctx.fillText(lines[0], NAME_RIGHT, y - 21, NAME_MAX_WIDTH);
    ctx.strokeText(lines[1], NAME_RIGHT, y + 21, NAME_MAX_WIDTH);
    ctx.fillText(lines[1], NAME_RIGHT, y + 21, NAME_MAX_WIDTH);
  }
  ctx.restore();
}

async function renderPage(state: PageState, page: number, name: string) {
  const config = PAGES[page];
  const [cardImage] = await Promise.all([loadImage(config.src), loadNameFont()]);
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = config.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable");
  ctx.drawImage(cardImage, 0, 0, CARD_WIDTH, config.height);
  config.nameYs.forEach((y) => drawNameAt(ctx, name, y));
  state.stamps.forEach((stamp, index) => drawStamp(ctx, state, stamp, index, config.height));
  return canvas;
}

async function renderExport(state: PageState, page: number, name: string) {
  const pageCanvas = await renderPage(state, page, name);
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = pageCanvas.height + FOOTER_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable");
  ctx.drawImage(pageCanvas, 0, 0);
  const footerY = pageCanvas.height;
  const gradient = ctx.createLinearGradient(0, footerY, CARD_WIDTH, footerY + FOOTER_HEIGHT);
  gradient.addColorStop(0, "#fff8fc");
  gradient.addColorStop(1, "#f7e9f2");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, footerY, CARD_WIDTH, FOOTER_HEIGHT);
  ctx.strokeStyle = "#b97aa9";
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, footerY + 1); ctx.lineTo(CARD_WIDTH, footerY + 1); ctx.stroke();

  const qrCanvas = document.createElement("canvas");
  await QRCode.toCanvas(qrCanvas, encodeState(page, state, name), {
    width: QR_SIZE, margin: 1, errorCorrectionLevel: "M",
    color: { dark: "#34202fff", light: "#fffaffff" },
  });
  const qrX = (CARD_WIDTH - QR_SIZE) / 2;
  const qrY = footerY + (FOOTER_HEIGHT - QR_SIZE) / 2;
  ctx.fillStyle = "#fffaff";
  ctx.beginPath(); ctx.roundRect(qrX - 12, qrY - 12, QR_SIZE + 24, QR_SIZE + 24, 18); ctx.fill();
  ctx.drawImage(qrCanvas, qrX, qrY, QR_SIZE, QR_SIZE);
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("画像を作成できませんでした")), "image/png"));
}

function clampToZones(value: number, zones: Array<[number, number]>) {
  for (const [min, max] of zones) if (value >= min && value <= max) return value;
  const edges = zones.flatMap(([min, max]) => [min, max]);
  return edges.reduce((nearest, edge) => Math.abs(edge - value) < Math.abs(nearest - value) ? edge : nearest, edges[0]);
}

function DraftHeart({ date }: { date: string }) { return <div className="draft-heart" aria-hidden="true"><span>{shortDate(date)}</span></div>; }

export default function StampCardApp() {
  const [pages, setPages] = useState<PageState[]>(createBlankPages);
  const [name, setName] = useState("");
  const [activePage, setActivePage] = useState(0);
  const [dirty, setDirty] = useState(() => PAGES.map(() => false));
  const [rendered, setRendered] = useState("");
  const [draft, setDraft] = useState<Stamp | null>(null);
  const [selectingPosition, setSelectingPosition] = useState(false);
  const [date, setDate] = useState(today());
  const [message, setMessage] = useState("カードを選び、お名前を入力してスタンプを押してください");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<PageState[]>([]);
  const [access, setAccess] = useState<"checking" | "admin" | "viewer">("checking");
  const cardRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const activePointerId = useRef<number | null>(null);

  useEffect(() => {
    const key = new URLSearchParams(location.hash.replace(/^#/, "")).get("admin") || new URLSearchParams(location.search).get("admin");
    sha256(key ?? "").then((hash) => {
      const authorized = Boolean(key) && hash === ADMIN_KEY_HASH;
      setAccess(authorized ? "admin" : "viewer");
      setMessage(authorized ? "管理モードです。6枚はそれぞれ独立して保存・読込できます" : key ? "管理キーが違います。閲覧モードで開いています" : "閲覧モードです。スタンプの追加には管理用URLが必要です");
    });
  }, []);

  const isAdmin = access === "admin";
  const activeState = pages[activePage];
  const activeConfig = PAGES[activePage];
  const totalStamps = useMemo(() => pages.reduce((sum, page) => sum + page.stamps.length, 0), [pages]);

  useEffect(() => {
    let active = true;
    renderPage(activeState, activePage, name).then((canvas) => active && setRendered(canvas.toDataURL("image/png")));
    return () => { active = false; };
  }, [activePage, activeState, name]);

  useEffect(() => {
    if (!selectingPosition) return;
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };
  }, [selectingPosition]);

  const draftStyle = useMemo(() => {
    if (!draft) return undefined;
    const style = stampStyle(activeState.id, activeState.stamps.length);
    return { left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, transform: `translate(-50%, -50%) rotate(${style.angle}deg) scale(${style.scale})` };
  }, [activeState.id, activeState.stamps.length, draft]);

  const positionFromPointer = useCallback((clientX: number, clientY: number) => {
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { x: Math.max(0.065, Math.min(0.935, (clientX - rect.left) / rect.width)), y: clampToZones((clientY - rect.top) / rect.height, activeConfig.zones), date };
  }, [activeConfig.zones, date]);

  const beginPositionSelection = () => {
    if (!isAdmin) { setMessage("このURLは閲覧専用です。管理用URLから開いてください"); return; }
    if (activeState.stamps.length >= activeConfig.capacity) { setMessage("このカードはいっぱいです。「保存して次のカードへ」を使えます"); return; }
    setDraft(null);
    setSelectingPosition(true);
    setMessage("スタンプモードです。カードをタップして位置を決めてください。ドラッグでも調整できます");
  };

  const placeDraftAt = (clientX: number, clientY: number) => {
    const target = positionFromPointer(clientX, clientY);
    if (!target) return;
    setDraft(target);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!selectingPosition) return;
    event.preventDefault();
    activePointerId.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    placeDraftAt(event.clientX, event.clientY);
    setMessage("仮置き中です。指で動かすか、矢印で微調整してから確定してください");
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!selectingPosition || activePointerId.current !== event.pointerId) return;
    event.preventDefault();
    placeDraftAt(event.clientX, event.clientY);
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    placeDraftAt(event.clientX, event.clientY);
    activePointerId.current = null;
  };

  const finishStamping = () => {
    if (draft) return;
    activePointerId.current = null;
    setSelectingPosition(false);
    setMessage(history.length ? "スタンプモードを終了しました。必要なら「最後のスタンプを取り消す」から修正できます" : "スタンプモードを終了しました。このカードだけ保存できます");
  };

  const nudge = (dx: number, dy: number) => setDraft((current) => current && ({ ...current, x: Math.max(0.065, Math.min(0.935, current.x + dx)), y: clampToZones(current.y + dy, activeConfig.zones) }));

  const commit = () => {
    if (!draft || !date) return;
    setHistory((items) => [...items.slice(-9), activeState]);
    setPages((items) => items.map((page, index) => index === activePage ? { ...page, stamps: [...page.stamps, { ...draft, date }] } : page));
    setDirty((items) => items.map((value, index) => index === activePage ? true : value));
    setDraft(null);
    const filled = activeState.stamps.length + 1 >= activeConfig.capacity;
    if (filled) setSelectingPosition(false);
    setMessage(filled ? "このカードがいっぱいになりました。保存してから次へ進めます" : "スタンプを押しました。続けてカードをタップできます");
    navigator.vibrate?.(35);
  };

  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setPages((items) => items.map((page, index) => index === activePage ? previous : page));
    setHistory((items) => items.slice(0, -1));
    setDirty((items) => items.map((value, index) => index === activePage ? true : value));
    setDraft(null);
    setMessage(selectingPosition ? "直前のスタンプを戻しました。続けてスタンプを押せます" : "ひとつ前の状態に戻しました");
  };

  const undoLastStamp = () => {
    if (!history.length || !confirm("最後に確定したスタンプを取り消しますか？")) return;
    undo();
    setMessage("最後のスタンプを取り消しました。押し直す場合は「スタンプを押す」を選んでください");
  };

  const selectPage = (next: number) => {
    if (next === activePage) return;
    const wasDirty = dirty[activePage];
    setActivePage(next);
    setDraft(null);
    setSelectingPosition(false);
    setHistory([]);
    setMessage(wasDirty ? `${activePage + 1}枚目の変更は画面内に保持されています。閉じる前に保存してください` : `${next + 1}枚目を表示しました`);
  };

  const newCard = () => {
    if (!isAdmin) return;
    if (totalStamps && !confirm("画面内の6枚をすべて新しく作り直しますか？")) return;
    setPages(createBlankPages()); setName(""); setActivePage(0); setDirty(PAGES.map(() => false)); setHistory([]); setDraft(null); setSelectingPosition(false);
    setMessage("新しい6枚セットです。まずお名前を入力してください");
    requestAnimationFrame(() => nameRef.current?.focus());
  };

  const importCard = async (file: File) => {
    setBusy(true); setMessage("画像のQRコードを読み取っています…");
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("画像を開けませんでした");
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const result = jsQR(data.data, data.width, data.height, { inversionAttempts: "attemptBoth" });
      const decoded = result && decodeState(result.data);
      if (!decoded) throw new Error("この形式のカードQRを見つけられませんでした");
      setPages((items) => items.map((page, index) => index === decoded.page ? { id: decoded.id, stamps: decoded.stamps } : page));
      setName(decoded.name); setActivePage(decoded.page); setDirty((items) => items.map((value, index) => index === decoded.page ? false : value)); setHistory([]); setDraft(null); setSelectingPosition(false);
      setMessage(`${decoded.page + 1}枚目を読み込み、${decoded.stamps.length}個のスタンプを復元しました`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "カードを読み込めませんでした"); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ""; }
  };

  const saveOrShare = async (moveNext = false) => {
    if (busy) return;
    setBusy(true); setMessage(`${activePage + 1}枚目だけを最新QR付きで作成しています…`);
    try {
      const canvas = await renderExport(activeState, activePage, name);
      const blob = await canvasToBlob(canvas);
      const filename = exportFilename(name, activePage);
      const file = new File([blob], filename, { type: "image/png" });
      if (prefersMobileShare() && navigator.share && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `スタンプカード ${activePage + 1}枚目` });
      else {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename; anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setDirty((items) => items.map((value, index) => index === activePage ? false : value));
      if (moveNext && activePage < PAGES.length - 1) { setActivePage(activePage + 1); setDraft(null); setSelectingPosition(false); setHistory([]); setMessage(`${activePage + 1}枚目を保存し、${activePage + 2}枚目へ移動しました`); }
      else setMessage(`${activePage + 1}枚目を保存・共有しました`);
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") setMessage("保存・共有をキャンセルしました");
      else setMessage(error instanceof Error ? error.message : "画像を保存できませんでした");
    }
    finally { setBusy(false); }
  };

  return (
    <main>
      <header className="topbar">
        <div><p className="eyebrow">メイドカフェメンバーシップ</p><h1>TOTO IN WONDERLAND</h1></div>
        <div className="header-actions"><span className={`mode-badge ${isAdmin ? "admin" : "viewer"}`}>{access === "checking" ? "確認中" : isAdmin ? "管理モード" : "閲覧モード"}</span><button className="text-button" onClick={newCard} disabled={!isAdmin}>新しく作る</button></div>
      </header>
      <section className="workspace" aria-label="TOTO IN WONDERLAND メイドカフェメンバーシップカード編集">
        <div className="status-row"><div className="count"><strong>{totalStamps}</strong><span> / {MAX_STAMPS}</span></div><p aria-live="polite">{message}</p></div>
        <label className="name-field"><span>お名前</span><input ref={nameRef} type="text" value={name} maxLength={20} placeholder="例：とと" disabled={!isAdmin}
          onChange={(event) => { setName(event.target.value); setDirty((items) => items.map((_, index) => pages[index].stamps.length ? true : items[index])); }}
          onFocus={() => setMessage("各カードの「お嬢様」の左側へ右揃えで表示します")} /><small>6枚共通。長い場合は2行になります</small></label>
        <nav className="page-tabs" aria-label="独立したカード画像">
          {PAGES.map((page, index) => <button key={page.src} className={index === activePage ? "active" : ""} onClick={() => selectPage(index)}>
            <strong>{index + 1}</strong><span>{page.label}{dirty[index] ? " •" : ""}</span><small>{pages[index].stamps.length} / {page.capacity}</small>
          </button>)}
        </nav>
        <div className="page-status"><strong>{activePage + 1}枚目</strong><span>{activeConfig.label}・この画像だけ保存できます{dirty[activePage] ? "・未保存" : ""}</span></div>
        <div className="stamp-start">
          <button onClick={beginPositionSelection} disabled={!isAdmin || activeState.stamps.length >= activeConfig.capacity}>
            ♡ スタンプを押す
          </button>
          {Boolean(history.length) && <button className="stamp-correction" onClick={undoLastStamp}>↶ 最後のスタンプを取り消す</button>}
          <small>スタンプモードでは画面を固定し、タップやドラッグで位置を調整できます</small>
        </div>
        <div className={`stamp-workbench ${selectingPosition ? "open" : ""}`} role={selectingPosition ? "dialog" : undefined} aria-modal={selectingPosition || undefined} aria-label={selectingPosition ? "スタンプモード" : undefined}>
          {selectingPosition && <div className="stamp-session-header">
            <div><strong>スタンプを押す</strong><small>{activeState.stamps.length} / {activeConfig.capacity}</small></div>
            <div className="stamp-session-header-actions"><button onClick={undo} disabled={!history.length || Boolean(draft)}>↶ 戻す</button><button onClick={finishStamping} disabled={Boolean(draft)}>{draft ? "先に位置を確定してください" : "終了"}</button></div>
          </div>}
          <div className="stamp-card-area">
            <div className={`card-stage ${selectingPosition ? "selecting" : ""} ${draft ? "placing" : ""} ${!isAdmin ? "locked" : ""}`} ref={cardRef}
              style={{ aspectRatio: `${CARD_WIDTH} / ${activeConfig.height}`, "--session-card-height": `calc((100vw - 20px) * ${activeConfig.height / CARD_WIDTH})` } as React.CSSProperties}
              onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={() => { activePointerId.current = null; }}
              role="img" aria-label={selectingPosition ? `${activePage + 1}枚目。タップまたはドラッグでスタンプ位置を調整` : `${activePage + 1}枚目。カード上をスワイプしてスクロールできます`}>
              {rendered && <img src={rendered} alt={`${activeConfig.label}、スタンプ${activeState.stamps.length}個`} draggable={false} />}
              {draft && <><div className="crosshair" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }} aria-hidden="true" /><div className="draft-wrap" style={draftStyle}><DraftHeart date={date} /></div></>}
            </div>
          </div>
          {selectingPosition && <div className={`stamp-session-panel ${draft ? "has-draft" : "ready"}`}>
            {draft ? <>
              <div className="precision-controls"><button aria-label="上に少し移動" onClick={() => nudge(0, -0.005)}>↑</button><button aria-label="左に少し移動" onClick={() => nudge(-0.005, 0)}>←</button><button aria-label="右に少し移動" onClick={() => nudge(0.005, 0)}>→</button><button aria-label="下に少し移動" onClick={() => nudge(0, 0.005)}>↓</button></div>
              <label className="date-field">日付<span className="date-input-shell"><input type="date" value={date} onChange={(event) => { setDate(event.target.value); setDraft((value) => value && { ...value, date: event.target.value }); }} /></span></label>
              <div className="confirm-actions"><button className="secondary" onClick={() => setDraft(null)}>仮置きを消す</button><button className="primary" onClick={commit} disabled={!date}>この位置で確定</button></div>
            </> : <>
              <div className="stamp-session-ready"><strong>カードをタップして位置を決める</strong><span>そのまま指を動かして調整できます</span></div>
              <label className="date-field">日付<span className="date-input-shell"><input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></span></label>
            </>}
          </div>}
        </div>
        <div className="main-actions">
          <button className="upload" onClick={() => fileRef.current?.click()} disabled={busy}><span className="action-icon">▣</span><span><strong>1枚を読み込む</strong><small>QRから該当カードを自動表示</small></span></button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg" hidden onChange={(event) => event.target.files?.[0] && importCard(event.target.files[0])} />
          <button className="save" onClick={() => saveOrShare(false)} disabled={busy}><span className="action-icon">↓</span><span><strong>この1枚を保存・共有</strong><small>このカード専用QR付きPNG</small></span></button>
        </div>
        {activePage < PAGES.length - 1 && <button className="save-next" onClick={() => saveOrShare(true)} disabled={busy}>このカードを保存して、次のカードへ →</button>}
        <details><summary>6枚の運用とQRについて</summary><p>6枚は独立しています。保存画像はカード本体とQRだけのシンプルな構成です。QRには、その1枚の種類・名前・スタンプ位置・日付だけが入り、画像を読み込むと対応するカードが自動で開きます。</p></details>
      </section>
    </main>
  );
}
