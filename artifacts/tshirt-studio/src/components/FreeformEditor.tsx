import { createPortal } from 'react-dom';
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Canvas, Circle, FabricImage, IText, PencilBrush, Rect, type FabricObject } from 'fabric';
import { ArrowDown, ArrowUp, Copy, Eraser, Eye, EyeOff, ImagePlus, Lock, Pencil, Plus, Redo2, RotateCcw, Sparkles, Square, Trash2, Type, Undo2, Unlock, X } from 'lucide-react';

type Side = 'front' | 'back' | 'left' | 'right';
type DocumentChange = { side: Side; artwork: string | null; document: string };

type FreeformEditorProps = {
  documents: Record<Side, string | null>;
  artwork: Record<Side, string | null>;
  text: Record<Side, string>;
  side: Side;
  overlayHost: HTMLElement | null;
  initialImageNeedsBackgroundPrompt?: boolean;
  onSideChange: (side: Side) => void;
  onChange: (change: DocumentChange & { textContent: string }) => void;
  onNotice: (message: string) => void;
};

const imageMimeTypes = ['image/png', 'image/jpeg', 'image/webp'];
type DesignLibraryAsset = { name: string; imageUrl: string; thumbnailUrl: string };

function designTitle(filename: string) {
  return filename
    .replace(/\.[^.]+$/, '')
    .replace(/\b\d{3,5}x\d{3,5}\b/gi, '')
    .replace(/\b\d{1,2}x\d{1,2}in\b/gi, '')
    .replace(/\b\d{2,4}dpi\b/gi, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function prepareImageDataUrl(source: string) {
  const image = new Image();
  image.decoding = 'async';
  image.src = source;
  await image.decode();

  const maxDimension = 2400;
  const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Image processing is unavailable in this browser.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/webp', 0.92);
  if (!/^data:image\/(?:png|jpeg|webp);base64,/.test(dataUrl)) {
    throw new Error('This browser could not prepare the selected image.');
  }
  if (dataUrl.length > 28_000_000) throw new Error('This image is too large to add to the editor.');
  return dataUrl;
}

const safeAreas: Record<Side, { left: number; top: number; width: number; height: number }> = {
  front: { left: 160, top: 190, width: 180, height: 215 },
  back: { left: 158, top: 145, width: 184, height: 260 },
  left: { left: 96, top: 178, width: 92, height: 58 },
  right: { left: 312, top: 178, width: 92, height: 58 },
};

function renderPrintArtwork(canvas: Canvas) {
  const zoom = canvas.getZoom();
  canvas.setZoom(1);
  const artwork = canvas.getObjects().length ? canvas.toDataURL({ format: 'png', multiplier: 2, enableRetinaScaling: false }) : null;
  canvas.setZoom(zoom);
  canvas.requestRenderAll();
  return artwork;
}

function layerName(object: FabricObject, index: number) {
  if (object instanceof IText) return `Text · ${object.text?.slice(0, 18) || 'New layer'}`;
  if (object instanceof FabricImage) return 'Image layer';
  if (object instanceof Circle) return 'Circle';
  if (object instanceof Rect) return 'Rectangle';
  return `${object.type} ${index + 1}`;
}

export function FreeformEditor({ documents, artwork: initialArtwork, text: initialText, side: activeSide, overlayHost, initialImageNeedsBackgroundPrompt = false, onSideChange, onChange, onNotice }: FreeformEditorProps) {
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<Canvas | null>(null);
  const sideRef = useRef<Side>(activeSide);
  const documentsRef = useRef<Record<Side, string | null>>({ ...documents });
  const legacyArtworkRef = useRef<Record<Side, string | null>>({ ...initialArtwork });
  const legacyTextRef = useRef<Record<Side, string>>({ ...initialText });
  const onChangeRef = useRef(onChange);
  const noticeRef = useRef(onNotice);
  const debounceRef = useRef<number | undefined>(undefined);
  const restoringRef = useRef(false);
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef(-1);
  const [side, setSide] = useState<Side>(activeSide);
  const sideChangeRef = useRef(onSideChange);
  const [objects, setObjects] = useState<FabricObject[]>([]);
  const [selected, setSelected] = useState<FabricObject | null>(null);
  const [ink, setInk] = useState('#252a35');
  const [fontSize, setFontSize] = useState(34);
  const [zoom, setZoom] = useState(100);
  const [drawing, setDrawing] = useState(false);
  const [backgroundTolerance, setBackgroundTolerance] = useState(14);
  const [removingBackground, setRemovingBackground] = useState(false);
  const [canvasReady, setCanvasReady] = useState(false);
  const [backgroundPromptOpen, setBackgroundPromptOpen] = useState(false);
  const [designLibraryOpen, setDesignLibraryOpen] = useState(false);
  const [designLibrary, setDesignLibrary] = useState<DesignLibraryAsset[]>([]);
  const [designLibraryLoading, setDesignLibraryLoading] = useState(false);
  const [designLibraryLoaded, setDesignLibraryLoaded] = useState(false);
  const [designSearch, setDesignSearch] = useState('');
  const imageInputRef = useRef<HTMLInputElement>(null);

  onChangeRef.current = onChange;
  noticeRef.current = onNotice;
  sideChangeRef.current = onSideChange;

  const syncLayers = (canvas: Canvas) => {
    setObjects([...canvas.getObjects()]);
    setSelected(canvas.getActiveObject() ?? null);
  };

  const persistCurrent = (canvas: Canvas) => {
    if (restoringRef.current) return;
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      const currentSide = sideRef.current;
      try {
        const document = JSON.stringify(canvas.toJSON());
        const artwork = renderPrintArtwork(canvas);
        documentsRef.current[currentSide] = document;
        onChangeRef.current({ side: currentSide, artwork, document, textContent: canvas.getObjects().filter((object) => object instanceof IText).map((object) => (object as IText).text ?? '').join(' ').trim() });
        syncLayers(canvas);
      } catch {
        noticeRef.current('Could not render the print preview. Try removing a large image.');
      }
    }, 220);
  };

  const pushHistory = (canvas: Canvas) => {
    const snapshot = JSON.stringify(canvas.toJSON());
    const history = historyRef.current.slice(0, historyIndexRef.current + 1);
    if (history.at(-1) !== snapshot) history.push(snapshot);
    historyRef.current = history;
    historyIndexRef.current = history.length - 1;
  };

  useEffect(() => {
    if (!overlayHost || !canvasHostRef.current) return;
    const element = document.createElement('canvas');
    canvasHostRef.current.appendChild(element);
    const canvas = new Canvas(element, {
      width: 500,
      height: 540,
      preserveObjectStacking: true,
      selection: true,
      controlsAboveOverlay: true,
    });
    canvasRef.current = canvas;
    const onSelection = () => syncLayers(canvas);
    const onModified = () => { pushHistory(canvas); persistCurrent(canvas); };
    const onAdded = () => { if (!restoringRef.current) { pushHistory(canvas); persistCurrent(canvas); } };
    const onRemoved = () => { if (!restoringRef.current) { pushHistory(canvas); persistCurrent(canvas); } };
    canvas.on('selection:created', onSelection);
    canvas.on('selection:updated', onSelection);
    canvas.on('selection:cleared', onSelection);
    canvas.on('object:modified', onModified);
    canvas.on('object:added', onAdded);
    canvas.on('object:removed', onRemoved);
    canvas.on('text:changed', onModified);
    setCanvasReady(true);
    pushHistory(canvas);
    const initial = documentsRef.current[sideRef.current];
    if (initial) {
      restoringRef.current = true;
      void canvas.loadFromJSON(initial).then(() => {
        canvas.requestRenderAll();
        syncLayers(canvas);
        restoringRef.current = false;
        pushHistory(canvas);
      }).catch(() => { restoringRef.current = false; noticeRef.current('The saved print layers could not be opened.'); });
    } else {
      void (async () => {
        const artwork = legacyArtworkRef.current[sideRef.current];
        if (artwork) {
          try { const image = await FabricImage.fromURL(artwork); const box = safeAreas[sideRef.current]; const scale = Math.min(box.width / (image.width || 1), box.height / (image.height || 1), 1); image.set({ left: box.left + (box.width - (image.width || 1) * scale) / 2, top: box.top + (box.height - (image.height || 1) * scale) / 2, scaleX: scale, scaleY: scale, cornerColor: '#e84b35', transparentCorners: false }); canvas.add(image); if (initialImageNeedsBackgroundPrompt) { canvas.setActiveObject(image); setBackgroundPromptOpen(true); } }
          catch { noticeRef.current('Could not restore the previous uploaded print.'); }
        }
        if (legacyTextRef.current[sideRef.current]) canvas.add(new IText(legacyTextRef.current[sideRef.current], { left: safeAreas[sideRef.current].left + 8, top: safeAreas[sideRef.current].top + safeAreas[sideRef.current].height - 44, width: safeAreas[sideRef.current].width - 16, fontSize: 24, fill: '#252a35', textAlign: 'center', fontWeight: 'bold' }));
        canvas.requestRenderAll();
        syncLayers(canvas);
        pushHistory(canvas);
      })();
    }
    return () => {
      window.clearTimeout(debounceRef.current);
      void canvas.dispose();
      canvasRef.current = null;
    };
  }, [overlayHost, initialImageNeedsBackgroundPrompt]);

  const switchSide = useCallback(async (nextSide: Side, notifyParent = true) => {
    const canvas = canvasRef.current;
    if (!canvas || nextSide === sideRef.current) return;
    window.clearTimeout(debounceRef.current);
    const oldSide = sideRef.current;
    documentsRef.current[oldSide] = JSON.stringify(canvas.toJSON());
    restoringRef.current = true;
    canvas.discardActiveObject();
    canvas.clear();
    sideRef.current = nextSide;
    setSide(nextSide);
    historyRef.current = [];
    historyIndexRef.current = -1;
    const document = documentsRef.current[nextSide];
    if (document) {
      try { await canvas.loadFromJSON(document); } catch { noticeRef.current('Could not load the saved layers for this side.'); }
    } else {
      const artwork = legacyArtworkRef.current[nextSide];
      if (artwork) {
        try { const image = await FabricImage.fromURL(artwork); const box = safeAreas[nextSide]; const scale = Math.min(box.width / (image.width || 1), box.height / (image.height || 1), 1); image.set({ left: box.left + (box.width - (image.width || 1) * scale) / 2, top: box.top + (box.height - (image.height || 1) * scale) / 2, scaleX: scale, scaleY: scale, cornerColor: '#e84b35', transparentCorners: false }); canvas.add(image); }
        catch { noticeRef.current('Could not restore the previous uploaded print.'); }
      }
      if (legacyTextRef.current[nextSide]) canvas.add(new IText(legacyTextRef.current[nextSide], { left: safeAreas[nextSide].left + 8, top: safeAreas[nextSide].top + safeAreas[nextSide].height - 44, width: safeAreas[nextSide].width - 16, fontSize: 24, fill: '#252a35', textAlign: 'center', fontWeight: 'bold' }));
    }
    canvas.requestRenderAll();
    syncLayers(canvas);
    restoringRef.current = false;
    pushHistory(canvas);
    const artwork = renderPrintArtwork(canvas);
    onChangeRef.current({ side: nextSide, artwork, document: JSON.stringify(canvas.toJSON()), textContent: canvas.getObjects().filter((object) => object instanceof IText).map((object) => (object as IText).text ?? '').join(' ').trim() });
    if (notifyParent) sideChangeRef.current(nextSide);
  }, []);

  useEffect(() => {
    if (activeSide !== sideRef.current) void switchSide(activeSide, false);
  }, [activeSide, switchSide]);

  const addText = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = Math.min(320, canvas.getWidth() - 32);
    const text = new IText('Your text', { left: (canvas.getWidth() - width) / 2, top: (canvas.getHeight() - fontSize) / 2, width, fontSize, fill: ink, fontFamily: 'Arial', fontWeight: 'bold', textAlign: 'center', editable: true, cornerColor: '#e84b35', transparentCorners: false, borderColor: '#e84b35' });
    canvas.add(text);
    canvas.setActiveObject(text);
    canvas.requestRenderAll();
    syncLayers(canvas);
  };

  const addShape = (shape: 'rect' | 'circle') => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const object = shape === 'rect'
      ? new Rect({ left: (canvas.getWidth() - 180) / 2, top: (canvas.getHeight() - 100) / 2, width: 180, height: 100, fill: ink, rx: 8, ry: 8, cornerColor: '#e84b35', transparentCorners: false })
      : new Circle({ left: canvas.getWidth() / 2 - 45, top: canvas.getHeight() / 2 - 45, radius: 45, fill: ink, cornerColor: '#e84b35', transparentCorners: false });
    canvas.add(object);
    canvas.setActiveObject(object);
    canvas.requestRenderAll();
    syncLayers(canvas);
  };

  const toggleDrawing = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const next = !canvas.isDrawingMode;
    if (next) {
      const brush = new PencilBrush(canvas);
      brush.width = 8;
      brush.color = ink;
      canvas.freeDrawingBrush = brush;
    }
    canvas.isDrawingMode = next;
    canvas.selection = !next;
    setDrawing(next);
  };

  const setActiveColor = (value: string) => {
    setInk(value);
    const canvas = canvasRef.current;
    if (canvas?.freeDrawingBrush instanceof PencilBrush) canvas.freeDrawingBrush.color = value;
    const active = canvas?.getActiveObject();
    if (active) {
      active.set('fill', value);
      canvas?.requestRenderAll();
      if (canvas) persistCurrent(canvas);
    }
  };

  const addImageSource = async (source: string) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const preparedImage = await prepareImageDataUrl(source);
      const image = await FabricImage.fromURL(preparedImage);
      const scale = Math.min(200 / (image.width || 1), 220 / (image.height || 1), 1);
      image.set({
        left: (canvas.getWidth() - (image.width || 1) * scale) / 2,
        top: (canvas.getHeight() - (image.height || 1) * scale) / 2,
        scaleX: scale,
        scaleY: scale,
        cornerColor: '#e84b35',
        transparentCorners: false,
      });
      canvas.add(image);
      canvas.setActiveObject(image);
      canvas.requestRenderAll();
      syncLayers(canvas);
      setDesignLibraryOpen(false);
      setBackgroundPromptOpen(true);
    } catch (error) {
      noticeRef.current(error instanceof Error ? error.message : 'This image could not be opened.');
    }
  };

  const addImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    if (!imageMimeTypes.includes(file.type) || file.size > 20 * 1024 * 1024) {
      noticeRef.current('Choose a PNG, JPG or WebP up to 20 MB.');
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    void addImageSource(objectUrl).finally(() => URL.revokeObjectURL(objectUrl));
  };

  const toggleDesignLibrary = () => {
    const nextOpen = !designLibraryOpen;
    setDesignLibraryOpen(nextOpen);
    if (!nextOpen || designLibraryLoaded || designLibraryLoading) return;
    setDesignLibraryLoading(true);
    void fetch('/api/design-library')
      .then(async (response) => {
        const result = await response.json() as { designs?: DesignLibraryAsset[]; error?: string };
        if (!response.ok || !Array.isArray(result.designs)) throw new Error(result.error ?? 'Could not load ready-made designs.');
        setDesignLibrary(result.designs);
        setDesignLibraryLoaded(true);
      })
      .catch((error: unknown) => noticeRef.current(error instanceof Error ? error.message : 'Could not load ready-made designs.'))
      .finally(() => setDesignLibraryLoading(false));
  };

  const filteredDesigns = designLibrary.filter((design) => designTitle(design.name).toLowerCase().includes(designSearch.trim().toLowerCase()));

  const removePlainBackground = async () => {
    const canvas = canvasRef.current;
    const source = selected instanceof FabricImage ? selected : null;
    if (!canvas || !source) return;
    setRemovingBackground(true);
    try {
      const sourceElement = source.getElement() as HTMLImageElement;
      const scale = Math.min(1, 1800 / Math.max(sourceElement.naturalWidth || sourceElement.width, sourceElement.naturalHeight || sourceElement.height));
      const width = Math.max(1, Math.round((sourceElement.naturalWidth || sourceElement.width) * scale));
      const height = Math.max(1, Math.round((sourceElement.naturalHeight || sourceElement.height) * scale));
      const work = document.createElement('canvas');
      work.width = width;
      work.height = height;
      const context = work.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Canvas image processing is unavailable.');
      context.drawImage(sourceElement, 0, 0, width, height);
      const imageData = context.getImageData(0, 0, width, height);
      const pixels = imageData.data;
      const visited = new Uint8Array(width * height);
      const queue = new Int32Array(width * height);
      let head = 0;
      let tail = 0;
      const sampleSize = Math.max(1, Math.min(32, Math.round(Math.min(width, height) * 0.06)));
      const colorSamples = new Map<number, { count: number; red: number; green: number; blue: number }>();
      const samplePixel = (x: number, y: number) => {
        const offset = (y * width + x) * 4;
        if (pixels[offset + 3] < 16) return;
        const red = pixels[offset];
        const green = pixels[offset + 1];
        const blue = pixels[offset + 2];
        const key = ((red >> 3) << 10) | ((green >> 3) << 5) | (blue >> 3);
        const sample = colorSamples.get(key) ?? { count: 0, red: 0, green: 0, blue: 0 };
        sample.count += 1;
        sample.red += red;
        sample.green += green;
        sample.blue += blue;
        colorSamples.set(key, sample);
      };
      for (let y = 0; y < sampleSize; y += 2) {
        for (let x = 0; x < sampleSize; x += 2) {
          samplePixel(x, y);
          samplePixel(width - 1 - x, y);
          samplePixel(x, height - 1 - y);
          samplePixel(width - 1 - x, height - 1 - y);
        }
      }
      const dominantSample = [...colorSamples.values()].sort((first, second) => second.count - first.count)[0];
      if (!dominantSample) {
        noticeRef.current('No solid background was detected at the image edges.');
        return;
      }
      const background = [
        dominantSample.red / dominantSample.count,
        dominantSample.green / dominantSample.count,
        dominantSample.blue / dominantSample.count,
      ];
      const edgeFeather = Math.max(4, Math.round(backgroundTolerance * 0.35));
      const matches = (index: number) => {
        const offset = index * 4;
        if (pixels[offset + 3] < 16) return false;
        return [0, 1, 2].every((channel) => Math.abs(pixels[offset + channel] - background[channel]) <= backgroundTolerance + edgeFeather);
      };
      const enqueue = (index: number) => {
        if (index < 0 || index >= width * height || visited[index] || !matches(index)) return;
        visited[index] = 1;
        queue[tail++] = index;
      };
      for (let x = 0; x < width; x += 1) { enqueue(x); enqueue((height - 1) * width + x); }
      for (let y = 0; y < height; y += 1) { enqueue(y * width); enqueue(y * width + width - 1); }
      while (head < tail) {
        const index = queue[head++];
        const offset = index * 4;
        const colorDifference = Math.max(
          Math.abs(pixels[offset] - background[0]),
          Math.abs(pixels[offset + 1] - background[1]),
          Math.abs(pixels[offset + 2] - background[2]),
        );
        pixels[offset + 3] = colorDifference <= backgroundTolerance
          ? 0
          : Math.round(pixels[offset + 3] * Math.min(1, (colorDifference - backgroundTolerance) / edgeFeather));
        const x = index % width;
        if (x > 0) enqueue(index - 1);
        if (x + 1 < width) enqueue(index + 1);
        if (index >= width) enqueue(index - width);
        if (index + width < width * height) enqueue(index + width);
      }
      context.putImageData(imageData, 0, 0);
      const replacement = await FabricImage.fromURL(work.toDataURL('image/png'));
      replacement.set({ left: source.left, top: source.top, scaleX: source.scaleX, scaleY: source.scaleY, angle: source.angle, flipX: source.flipX, flipY: source.flipY, opacity: source.opacity, cornerColor: '#e84b35', transparentCorners: false });
      canvas.remove(source);
      canvas.add(replacement);
      canvas.setActiveObject(replacement);
      canvas.requestRenderAll();
      pushHistory(canvas);
      persistCurrent(canvas);
      syncLayers(canvas);
      noticeRef.current(tail ? 'Plain background removed with softened edge pixels. Inspect the cutout and undo if needed.' : 'No plain background pixels were detected at the image edges.');
    } catch (error) {
      noticeRef.current(error instanceof Error ? error.message : 'Background removal failed.');
    } finally {
      setRemovingBackground(false);
    }
  };

  const selectedText = selected instanceof IText ? selected : null;
  const selectedImage = selected instanceof FabricImage ? selected : null;
  const changeSelectedText = (property: 'fill' | 'fontSize' | 'fontFamily' | 'fontWeight', value: string | number) => {
    if (!selectedText) return;
    selectedText.set(property, value);
    if (property === 'fill') setInk(String(value));
    if (property === 'fontSize') setFontSize(Number(value));
    canvasRef.current?.requestRenderAll();
    if (canvasRef.current) persistCurrent(canvasRef.current);
  };
  const deleteSelected = () => {
    const canvas = canvasRef.current;
    const active = canvas?.getActiveObject();
    if (!canvas || !active) return;
    canvas.remove(active);
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    syncLayers(canvas);
  };
  const duplicateSelected = async () => {
    const canvas = canvasRef.current;
    const active = canvas?.getActiveObject();
    if (!canvas || !active) return;
    const clone = await active.clone();
    clone.set({ left: (active.left ?? 0) + 22, top: (active.top ?? 0) + 22 });
    canvas.add(clone);
    canvas.setActiveObject(clone);
    canvas.requestRenderAll();
    syncLayers(canvas);
  };
  const moveLayer = (object: FabricObject, direction: 'up' | 'down') => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (direction === 'up') canvas.bringObjectForward(object);
    else canvas.sendObjectBackwards(object);
    canvas.requestRenderAll();
    pushHistory(canvas);
    persistCurrent(canvas);
    syncLayers(canvas);
  };
  const changeObject = (property: 'angle' | 'opacity', value: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !selected) return;
    selected.set(property, value);
    pushHistory(canvas);
    selected.setCoords();
    canvas.requestRenderAll();
    persistCurrent(canvas);
    syncLayers(canvas);
  };
  const toggleVisibility = (object: FabricObject) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    object.set('visible', !object.visible);
    canvas.requestRenderAll();
    pushHistory(canvas);
    persistCurrent(canvas);
    syncLayers(canvas);
  };
  const changeZoom = (value: number) => {
    setZoom(value);
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setZoom(value / 100);
    canvas.requestRenderAll();
  };
  const toggleLock = () => {
    const canvas = canvasRef.current;
    const active = canvas?.getActiveObject();
    if (!canvas || !active) return;
    const locked = !active.lockMovementX;
    active.set({ lockMovementX: locked, lockMovementY: locked, lockScalingX: locked, lockScalingY: locked, lockRotation: locked, hasControls: !locked, selectable: true, evented: true });
    canvas.requestRenderAll();
    syncLayers(canvas);
    persistCurrent(canvas);
  };
  const restoreHistory = async (direction: -1 | 1) => {
    const canvas = canvasRef.current;
    const next = historyIndexRef.current + direction;
    const snapshot = historyRef.current[next];
    if (!canvas || !snapshot || next < 0 || next >= historyRef.current.length) return;
    historyIndexRef.current = next;
    restoringRef.current = true;
    await canvas.loadFromJSON(snapshot);
    canvas.requestRenderAll();
    syncLayers(canvas);
    restoringRef.current = false;
    persistCurrent(canvas);
  };

  return <section className={`freeform-editor ${overlayHost ? 'freeform-inline-controls' : ''}`} aria-label="Freeform print designer">
    {overlayHost && createPortal(<div ref={canvasHostRef} />, overlayHost)}
    <header className="freeform-heading"><div><span className="eyebrow">FREEFORM STUDIO · {side === 'left' ? 'LEFT SLEEVE' : side === 'right' ? 'RIGHT SLEEVE' : side.toUpperCase()}</span><strong>Edit directly on the T-shirt.</strong></div><div className="freeform-side-tabs">{(['front', 'back', 'left', 'right'] as Side[]).map((item) => <button key={item} className={side === item ? 'active' : ''} onClick={() => void switchSide(item)}>{item === 'left' ? 'Left sleeve' : item === 'right' ? 'Right sleeve' : item}</button>)}</div></header>
    <div className="freeform-toolbar"><button onClick={addText}><Type size={15} /> Add text</button><button onClick={toggleDesignLibrary} aria-expanded={designLibraryOpen}><Sparkles size={15} /> Ready-made designs</button><button onClick={() => imageInputRef.current?.click()}><ImagePlus size={15} /> Add image</button><input ref={imageInputRef} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={addImage} />{selectedImage && <button className="remove-background-action" disabled={removingBackground} onClick={() => void removePlainBackground()} title="Remove a plain image background on this device"><Eraser size={15} /> {removingBackground ? 'Removing…' : 'Remove background'}</button>}<button className={drawing ? 'active' : ''} onClick={toggleDrawing}><Pencil size={15} /> {drawing ? 'Stop drawing' : 'Draw'}</button><button onClick={() => addShape('rect')}><Square size={15} /> Rectangle</button><button onClick={() => addShape('circle')}><Plus size={15} /> Circle</button><label className="freeform-color-picker">Color<input type="color" value={ink} onChange={(event) => setActiveColor(event.target.value)} /></label><label className="freeform-zoom">Zoom {zoom}%<input aria-label="Canvas zoom" type="range" min="50" max="200" step="10" value={zoom} onChange={(event) => changeZoom(Number(event.target.value))} /></label><span className="freeform-spacer" /><button aria-label="Undo" disabled={!canvasReady || historyIndexRef.current <= 0} onClick={() => void restoreHistory(-1)}><Undo2 size={15} /></button><button aria-label="Redo" disabled={!canvasReady || historyIndexRef.current >= historyRef.current.length - 1} onClick={() => void restoreHistory(1)}><Redo2 size={15} /></button></div>
    {designLibraryOpen && <section className="design-library" aria-label="Ready-made print designs">
      <header><div><strong>Choose a ready-made design</strong><small>{designLibrary.length} designs from your library · selected art is added as an editable layer</small></div><button aria-label="Close design library" onClick={() => setDesignLibraryOpen(false)}><X size={15} /></button></header>
      <input className="design-library-search" type="search" value={designSearch} onChange={(event) => setDesignSearch(event.target.value)} placeholder="Search designs" aria-label="Search ready-made designs" />
      {designLibraryLoading && <p className="design-library-message">Loading designs…</p>}
      {!designLibraryLoading && designLibraryLoaded && filteredDesigns.length === 0 && <p className="design-library-message">No designs match your search.</p>}
      <div className="design-library-grid">{filteredDesigns.map((design) => <button key={design.name} className="design-library-card" onClick={() => void addImageSource(design.imageUrl)} title={`Add ${designTitle(design.name)} to the shirt`}>
        <img src={design.thumbnailUrl} alt="" loading="lazy" />
        <span>{designTitle(design.name)}</span>
        <small>Add to shirt</small>
      </button>)}</div>
    </section>}
    <div className="freeform-workspace">{!overlayHost && <div className="freeform-canvas-wrap"><div className="freeform-artboard"><div ref={canvasHostRef} /></div><small>Drag layers anywhere on the shirt · use corner handles to resize · rotate with the top handle</small></div>}
      <aside className="freeform-properties"><div className="freeform-property-title"><strong>{selected ? layerName(selected, objects.indexOf(selected)) : 'No layer selected'}</strong><div>{selected && <><button aria-label="Duplicate layer" onClick={() => void duplicateSelected()}><Copy size={14} /></button><button aria-label="Lock or unlock layer" onClick={toggleLock}>{selected.lockMovementX ? <Lock size={14} /> : <Unlock size={14} />}</button><button aria-label="Delete layer" onClick={deleteSelected}><Trash2 size={14} /></button></>}</div></div>{selectedText && <><label>Text color<input type="color" value={String(selectedText.fill ?? ink)} onChange={(event) => changeSelectedText('fill', event.target.value)} /></label><label>Font size<input type="range" min="12" max="120" value={Number(selectedText.fontSize ?? fontSize)} onChange={(event) => changeSelectedText('fontSize', Number(event.target.value))} /><span>{Number(selectedText.fontSize ?? fontSize)} px</span></label><label>Typeface<select value={String(selectedText.fontFamily ?? 'Arial')} onChange={(event) => changeSelectedText('fontFamily', event.target.value)}><option>Arial</option><option>Georgia</option><option>Impact</option><option>Courier New</option><option>Trebuchet MS</option></select></label></>}{selected && <>{!selectedImage && <label>Layer color<input type="color" value={String(selected.fill ?? ink)} onChange={(event) => { setInk(event.target.value); selected.set('fill', event.target.value); canvasRef.current?.requestRenderAll(); if (canvasRef.current) persistCurrent(canvasRef.current); }} /></label>}<label>Rotation<input type="range" min="-180" max="180" value={Math.round(selected.angle ?? 0)} onChange={(event) => changeObject('angle', Number(event.target.value))} /><span>{Math.round(selected.angle ?? 0)}°</span></label><label>Opacity<input type="range" min="0.1" max="1" step="0.05" value={selected.opacity ?? 1} onChange={(event) => changeObject('opacity', Number(event.target.value))} /><span>{Math.round((selected.opacity ?? 1) * 100)}%</span></label><div className="layer-order-buttons"><button onClick={() => moveLayer(selected, 'up')}><ArrowUp size={13} /> Bring forward</button><button onClick={() => moveLayer(selected, 'down')}><ArrowDown size={13} /> Send backward</button></div></>}
      <div className="layer-list-heading"><strong>Layers</strong><span>{objects.length}</span></div><div className="freeform-layer-list">{objects.map((object, index) => <div key={`${index}-${object.type}`} className={`freeform-layer-row ${selected === object ? 'active' : ''}`}><button className="freeform-layer-select" onClick={() => { canvasRef.current?.setActiveObject(object); canvasRef.current?.requestRenderAll(); syncLayers(canvasRef.current!); }}><span>{layerName(object, index)}</span></button><button className="freeform-layer-visibility" aria-label={`${object.visible ? 'Hide' : 'Show'} ${layerName(object, index)}`} onClick={() => toggleVisibility(object)}>{object.visible ? <Eye size={13} /> : <EyeOff size={13} />}</button>{object.lockMovementX && <Lock size={12} />}</div>)}</div><button className="clear-selection" onClick={() => { canvasRef.current?.discardActiveObject(); canvasRef.current?.requestRenderAll(); if (canvasRef.current) syncLayers(canvasRef.current); }}><X size={13} /> Deselect</button></aside>
    </div>
    {backgroundPromptOpen && selectedImage && <div className="background-removal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !removingBackground) setBackgroundPromptOpen(false); }}>
      <section className="background-removal-dialog" role="dialog" aria-modal="true" aria-labelledby="background-prompt-title">
        <button className="background-removal-close" aria-label="Close background removal options" disabled={removingBackground} onClick={() => setBackgroundPromptOpen(false)}><X size={17} /></button>
        <span className="eyebrow"><Eraser size={13} /> IMAGE OPTIONS</span>
        <h3 id="background-prompt-title">Remove the background?</h3>
        <p>Want a clean sticker-style print? Remove a plain background now, or keep the artwork exactly as it is.</p>
        <label className="background-removal-tolerance">Background sensitivity <strong>{backgroundTolerance}</strong><input type="range" min="8" max="40" value={backgroundTolerance} onChange={(event) => setBackgroundTolerance(Number(event.target.value))} /></label>
        <small>Works best on solid-color backgrounds. Lower sensitivity preserves more edge detail; softened edges and undo help avoid removing fine artwork.</small>
        <div className="background-removal-actions">
          <button className="background-removal-confirm" disabled={removingBackground} onClick={() => { void removePlainBackground().finally(() => setBackgroundPromptOpen(false)); }}><Eraser size={15} /> {removingBackground ? 'Removing…' : 'Remove background'}</button>
          <button className="background-removal-keep" disabled={removingBackground} onClick={() => setBackgroundPromptOpen(false)}>Keep as is</button>
        </div>
      </section>
    </div>}
    {selectedImage && !backgroundPromptOpen && <div className="background-removal"><div><strong>Background removal</strong><small>Runs on this device and works best with solid-color backgrounds. Use lower sensitivity to preserve fine edges; undo if the cutout removes part of your design.</small></div><label>Tolerance<input type="range" min="8" max="40" value={backgroundTolerance} onChange={(event) => setBackgroundTolerance(Number(event.target.value))} /></label></div>}
    <p className="freeform-note"><RotateCcw size={13} /> Place text, shapes and stickers anywhere on the shirt. The shirt silhouette clips artwork to the fabric.</p>
  </section>;
}
