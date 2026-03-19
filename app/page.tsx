'use client'

import { useState, useCallback, useRef } from 'react'

interface PoseResult {
  id: string
  name: string
  label: string
  base64: string
  mediaType: string
  error?: boolean
  errorMessage?: string
}

type AppState = 'idle' | 'generating' | 'complete' | 'error'

interface UploadedImage {
  base64: string
  preview: string
  mimeType: string
  fileName: string
  fileSize: number
}

const POSE_SLOTS = [
  { id: 'front',         label: 'Front View',     num: '01' },
  { id: 'three-quarter', label: '¾ Angle',        num: '02' },
  { id: 'profile',       label: 'Profile',        num: '03' },
  { id: 'back',          label: 'Back View',      num: '04' },
  { id: 'walking',       label: 'Walking',        num: '05' },
  { id: 'seated',        label: 'Seated',         num: '06' },
  { id: 'forty-five',    label: 'Intimate Close', num: '07' },
  { id: 'reclining',     label: 'Reclining',      num: '08' },
]

const S = {
  gold:     '#F0C060',
  goldDim:  '#D4A040',
  goldDeep: '#8A6020',
  bg:       '#1A1A1A',
  surface:  '#242424',
  border:   '#444444',
  borderRaised: '#555555',
  text:     '#F5F0E8',
  textDim:  '#C0B8A8',
  textMuted:'#888070',
  green:    '#4EC97A',
  greenDim: '#1A6A3A',
  red:      '#F06060',
  redDim:   '#8A2020',
}

export default function Home() {
  const [uploaded,    setUploaded]   = useState<UploadedImage | null>(null)
  const [appState,    setAppState]   = useState<AppState>('idle')
  const [poses,       setPoses]      = useState<(PoseResult | null)[]>(Array(8).fill(null))
  const [progress,    setProgress]   = useState({ current: 0, total: 8, poseName: '', currentIndex: -1 })
  const [isDragging,  setIsDragging] = useState(false)
  const [errorMsg,    setErrorMsg]   = useState('')
  const [batchSize,   setBatchSize]  = useState<1 | 3 | 8>(8)
  const [nextStart,   setNextStart]  = useState(0)
  const fileInputRef  = useRef<HTMLInputElement>(null)
  const abortRef      = useRef<AbortController | null>(null)

  const processFile = useCallback((file: File) => {
    if (!file.type.match(/^image\/(jpeg|png|webp)$/)) {
      setErrorMsg('Please upload a JPG, PNG, or WebP image.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Image must be under 5MB.')
      return
    }
    setErrorMsg('')
    const reader = new FileReader()
    reader.onload = (e) => {
      const dataUrl = e.target?.result as string
      const base64  = dataUrl.split(',')[1]
      setUploaded({ base64, preview: dataUrl, mimeType: file.type, fileName: file.name, fileSize: file.size })
      setPoses(Array(8).fill(null))
      setNextStart(0)
      setAppState('idle')
    }
    reader.readAsDataURL(file)
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) processFile(file)
  }, [processFile])

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setAppState('complete')
    setProgress(p => ({ ...p, currentIndex: -1 }))
  }, [])

  const generatePoses = useCallback(async (startIndex = 0) => {
    if (!uploaded || appState === 'generating') return

    const abort = new AbortController()
    abortRef.current = abort

    setAppState('generating')
    setErrorMsg('')
    if (startIndex === 0) setPoses(Array(8).fill(null))
    setProgress({ current: startIndex, total: 8, poseName: '', currentIndex: -1 })

    try {
      const response = await fetch('/api/generate-poses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: uploaded.base64,
          mimeType: uploaded.mimeType,
          startIndex,
          count: batchSize,
        }),
        signal: abort.signal,
      })
      if (!response.ok) throw new Error(`Server error ${response.status}`)

      const reader  = response.body?.getReader()
      if (!reader)  throw new Error('No stream')
      const decoder = new TextDecoder()
      let buffer    = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          try {
            const data = JSON.parse(line.slice(6))
            if (data.type === 'progress') {
              setProgress({ current: data.current, total: data.total, poseName: data.poseName, currentIndex: data.index })
            } else if (data.type === 'image') {
              setPoses(prev => {
                const next = [...prev]
                next[data.index] = { id: data.id, name: data.name, label: data.label, base64: data.base64, mediaType: data.mediaType }
                return next
              })
            } else if (data.type === 'error') {
              setPoses(prev => {
                const next = [...prev]
                next[data.index] = { id: data.id, name: data.name, label: data.label, base64: '', mediaType: '', error: true, errorMessage: data.message }
                return next
              })
            } else if (data.type === 'complete') {
              setAppState('complete')
              setNextStart(data.nextIndex ?? 8)
              setProgress(p => ({ ...p, currentIndex: -1 }))
            }
          } catch { /* skip */ }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      setErrorMsg(err instanceof Error ? err.message : 'Generation failed.')
      setAppState('error')
    }
  }, [uploaded, appState, batchSize])

  const downloadSingle = useCallback((pose: PoseResult) => {
    const a = document.createElement('a')
    a.href     = `data:${pose.mediaType};base64,${pose.base64}`
    a.download = `pose-${pose.id}.png`
    a.click()
  }, [])

  const downloadGrid = useCallback(async () => {
    const completed = POSE_SLOTS.map(s => poses.find(p => p?.id === s.id && !p.error)).filter(Boolean) as PoseResult[]
    if (!completed.length) return

    const COLS = 4, ROWS = 2
    const CW = 500, CH = 667, PAD = 16, LH = 36, HEAD = 76
    const canvas = document.createElement('canvas')
    canvas.width  = COLS * CW + (COLS + 1) * PAD
    canvas.height = HEAD + ROWS * (CH + LH) + (ROWS + 1) * PAD
    const ctx = canvas.getContext('2d')!

    ctx.fillStyle = '#070707'
    ctx.fillRect(0, 0, canvas.width, canvas.height)

    ctx.fillStyle = '#C9A86C'
    ctx.font = '300 26px "Cormorant Garamond", serif'
    ctx.letterSpacing = '8px'
    ctx.textAlign = 'center'
    ctx.fillText('POSE  GRID', canvas.width / 2, 38)

    ctx.fillStyle = '#3A3828'
    ctx.font = '400 9px "IBM Plex Mono", monospace'
    ctx.letterSpacing = '3px'
    ctx.fillText('EDITORIAL BOUDOIR  ·  NANO BANANA PRO', canvas.width / 2, 58)

    const loadImg = (b: string, mt: string) => new Promise<HTMLImageElement>((res, rej) => {
      const img  = new Image()
      img.onload = () => res(img)
      img.onerror= rej
      img.src    = `data:${mt};base64,${b}`
    })

    for (let i = 0; i < Math.min(completed.length, 8); i++) {
      const p   = completed[i]
      const col = i % COLS, row = Math.floor(i / COLS)
      const x   = PAD + col * (CW + PAD)
      const y   = HEAD + PAD + row * (CH + LH + PAD)
      try {
        const img = await loadImg(p.base64, p.mediaType)
        ctx.drawImage(img, x, y, CW, CH)
        ctx.fillStyle = '#2A2218'
        ctx.font = '400 8px "IBM Plex Mono", monospace'
        ctx.letterSpacing = '2px'
        ctx.textAlign = 'left'
        ctx.fillText(`${POSE_SLOTS[i].num}  ·  ${POSE_SLOTS[i].label.toUpperCase()}`, x + 2, y + CH + 22)
      } catch {
        ctx.fillStyle = '#222222'
        ctx.fillRect(x, y, CW, CH)
      }
    }

    const a   = document.createElement('a')
    a.href     = canvas.toDataURL('image/png', 0.95)
    a.download = 'pose-grid.png'
    a.click()
  }, [poses])

  const isGenerating   = appState === 'generating'
  const completedCount = poses.filter(p => p && !p.error).length
  const failedCount    = poses.filter(p => p?.error).length
  const pct            = progress.total > 0 ? (progress.current / progress.total) * 100 : 0
  const fmtSize = (b: number) => b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: S.bg, color: S.text, fontFamily: 'var(--font-ibm-mono)', overflow: 'hidden' }}>

      {/* Ambient radial glow */}
      <div aria-hidden style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 0,
        background: 'radial-gradient(ellipse 55% 45% at 14% 55%, rgba(160,110,40,0.05) 0%, transparent 60%), radial-gradient(ellipse 35% 55% at 88% 18%, rgba(100,70,30,0.04) 0%, transparent 55%)'
      }} />

      {/* ────── NAV ────── */}
      <nav style={{
        position: 'relative', zIndex: 10, flexShrink: 0,
        height: 52, borderBottom: `1px solid ${S.border}`,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '0 24px', background: 'rgba(7,7,7,0.96)', backdropFilter: 'blur(12px)',
      }}>
        {/* Logo */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {/* Logo mark */}
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" style={{ opacity: 0.7 }}>
              <rect x="0.5" y="0.5" width="6" height="8" stroke={S.gold} strokeWidth="0.75" />
              <rect x="9.5" y="0.5" width="6" height="8" stroke={S.gold} strokeWidth="0.75" />
              <rect x="0.5" y="10.5" width="6" height="5" stroke={S.gold} strokeWidth="0.75" />
              <rect x="9.5" y="10.5" width="6" height="5" stroke={S.gold} strokeWidth="0.75" />
            </svg>
            <span style={{ fontFamily: 'var(--font-cormorant)', fontSize: 20, fontWeight: 400, letterSpacing: '0.14em', color: S.gold }}>
              POSE GRID
            </span>
          </div>
          <div style={{ width: 1, height: 14, background: '#444444' }} />
          <span style={{ fontSize: 7, letterSpacing: '0.3em', color: '#A09888', textTransform: 'uppercase' }}>
            Editorial Generator
          </span>
        </div>

        {/* Status cluster */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <div style={{
              width: 5, height: 5, borderRadius: '50%',
              background: isGenerating ? S.gold : appState === 'complete' ? S.green : '#383430',
              boxShadow: isGenerating ? `0 0 7px ${S.gold}80` : appState === 'complete' ? `0 0 6px ${S.green}60` : 'none',
              animation: isGenerating ? 'dotPulse 1.3s ease-in-out infinite' : 'none',
              transition: 'background 0.4s, box-shadow 0.4s',
            }} />
            <span style={{ fontSize: 7, letterSpacing: '0.22em', color: isGenerating ? S.goldDim : appState === 'complete' ? S.green : '#666', transition: 'color 0.4s' }}>
              {isGenerating
                ? `PROCESSING  ${progress.current} / ${progress.total}`
                : appState === 'complete'
                  ? `${completedCount} POSES READY`
                  : 'STANDBY'}
            </span>
          </div>
          <div style={{ width: 1, height: 12, background: '#444444' }} />
          <span style={{ fontSize: 7, letterSpacing: '0.18em', color: '#888070' }}>NANO BANANA PRO</span>
        </div>
      </nav>

      {/* ────── BODY ────── */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', position: 'relative', zIndex: 1 }}>

        {/* ════ SIDEBAR ════ */}
        <aside style={{
          width: 276, flexShrink: 0,
          borderRight: `1px solid ${S.border}`,
          display: 'flex', flexDirection: 'column',
          background: S.bg,
          overflow: 'hidden',
        }}>
          <div style={{ flex: 1, overflowY: 'auto', padding: '20px 18px 16px', display: 'flex', flexDirection: 'column', gap: 0 }}>

            {/* ── Section: Reference ── */}
            <SectionLabel>Reference Photo</SectionLabel>

            {/* Upload zone */}
            <div
              className="upload-zone"
              onDragOver={e => { e.preventDefault(); setIsDragging(true) }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => !isGenerating && fileInputRef.current?.click()}
              style={{
                position: 'relative', aspectRatio: '3/4',
                border: `1px solid ${isDragging ? S.gold : uploaded ? '#383028' : '#2C2C2C'}`,
                background: isDragging ? 'rgba(201,168,108,0.035)' : S.surface,
                cursor: isGenerating ? 'default' : 'pointer',
                overflow: 'hidden',
                transition: 'border-color 0.3s, background 0.3s',
              }}
            >
              {/* Viewfinder corners (no photo yet) */}
              {!uploaded && (
                <>
                  {(['tl','tr','bl','br'] as const).map(pos => (
                    <CornerBracket key={pos} pos={pos} active={isDragging} />
                  ))}
                </>
              )}

              {uploaded ? (
                <>
                  <img src={uploaded.preview} alt="Reference"
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />

                  {/* Change photo overlay */}
                  {!isGenerating && (
                    <div className="upload-change-hint" style={{
                      position: 'absolute', inset: 0, opacity: 0,
                      background: 'rgba(0,0,0,0)', display: 'flex',
                      alignItems: 'center', justifyContent: 'center',
                      flexDirection: 'column', gap: 8,
                      transition: 'opacity 0.25s, background 0.25s',
                    }}>
                      <div style={{ width: 28, height: 1, background: S.gold, marginBottom: 2 }} />
                      <span style={{ fontSize: 8, letterSpacing: '0.3em', color: '#E0D8C8' }}>CHANGE PHOTO</span>
                    </div>
                  )}

                  {/* File info */}
                  <div style={{
                    position: 'absolute', bottom: 0, left: 0, right: 0,
                    padding: '20px 10px 8px',
                    background: 'linear-gradient(to top, rgba(0,0,0,0.88) 0%, transparent 100%)',
                    pointerEvents: 'none',
                  }}>
                    <div style={{ fontSize: 7, letterSpacing: '0.12em', color: '#CCCCCC', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {uploaded.fileName}
                    </div>
                    <div style={{ fontSize: 7, letterSpacing: '0.1em', color: '#AAAAAA', marginTop: 2 }}>
                      {fmtSize(uploaded.fileSize)}
                    </div>
                  </div>
                </>
              ) : (
                <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
                  {/* Upload icon */}
                  <div style={{
                    width: 40, height: 40,
                    border: `1px solid ${isDragging ? S.gold : '#303030'}`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: isDragging ? S.gold : '#706860',
                    transition: 'all 0.3s',
                  }}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="M8 11V3M5 6l3-3 3 3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M2 13.5h12" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
                    </svg>
                  </div>
                  <div style={{ textAlign: 'center', lineHeight: 1 }}>
                    <div style={{ fontSize: 8, letterSpacing: '0.28em', color: isDragging ? S.gold : '#A09888', textTransform: 'uppercase', marginBottom: 8 }}>
                      {isDragging ? 'Release to Upload' : 'Drop Photo Here'}
                    </div>
                    <div style={{ fontSize: 7, color: '#888070', letterSpacing: '0.15em' }}>
                      JPG · PNG · WebP · 5MB max
                    </div>
                  </div>
                </div>
              )}
            </div>

            <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp"
              onChange={e => { const f = e.target.files?.[0]; if (f) processFile(f) }}
              style={{ display: 'none' }} />

            {/* Error */}
            {errorMsg && (
              <div style={{
                marginTop: 8, padding: '8px 10px',
                background: '#2A1010', border: `1px solid #884444`,
                fontSize: 8, color: '#F08080', letterSpacing: '0.1em', lineHeight: 1.7,
              }}>
                {errorMsg}
              </div>
            )}

            {/* ── Batch Size Selector ── */}
            {!isGenerating && (
              <div style={{ marginTop: 12, display: 'flex', gap: 4 }}>
                {([1, 3, 8] as const).map(n => (
                  <button
                    key={n}
                    onClick={() => setBatchSize(n)}
                    style={{
                      flex: 1, padding: '7px 0',
                      fontSize: 8, letterSpacing: '0.2em', fontFamily: 'var(--font-ibm-mono)',
                      border: `1px solid ${batchSize === n ? S.gold : '#444444'}`,
                      background: batchSize === n ? 'rgba(240,192,96,0.1)' : 'transparent',
                      color: batchSize === n ? S.gold : '#888070',
                      cursor: 'pointer', transition: 'all 0.2s',
                    }}
                  >
                    {n === 8 ? 'ALL' : `×${n}`}
                  </button>
                ))}
              </div>
            )}

            {/* ── Generate Button ── */}
            {!isGenerating && (
              <button
                onClick={() => generatePoses(nextStart > 0 && nextStart < 8 ? nextStart : 0)}
                disabled={!uploaded}
                style={{
                  width: '100%', marginTop: 6, padding: '14px 0',
                  fontSize: 9, letterSpacing: '0.38em', fontFamily: 'var(--font-ibm-mono)',
                  fontWeight: 600, textTransform: 'uppercase',
                  border: 'none', cursor: uploaded ? 'pointer' : 'not-allowed',
                  position: 'relative', overflow: 'hidden',
                  background: uploaded
                    ? 'linear-gradient(105deg, #9A7020 0%, #C9A86C 38%, #D6B878 55%, #B89040 80%, #9A7020 100%)'
                    : '#222222',
                  color: uploaded ? '#1A0E00' : '#706860',
                  transition: 'filter 0.25s, opacity 0.25s',
                }}
                onMouseEnter={e => { if (uploaded) (e.currentTarget as HTMLButtonElement).style.filter = 'brightness(1.12)' }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.filter = 'brightness(1)' }}
              >
                {nextStart > 0 && nextStart < 8
                  ? `Generate Next ${Math.min(batchSize, 8 - nextStart)}`
                  : completedCount > 0
                    ? 'Regenerate All'
                    : `Generate ${batchSize === 8 ? 'All 8' : batchSize}`}
                {uploaded && <div className="btn-glint" />}
              </button>
            )}

            {/* ── Stop Button ── */}
            {isGenerating && (
              <button
                onClick={stopGeneration}
                style={{
                  width: '100%', marginTop: 12, padding: '12px 0',
                  fontSize: 9, letterSpacing: '0.3em', fontFamily: 'var(--font-ibm-mono)',
                  fontWeight: 600, textTransform: 'uppercase',
                  border: `1px solid #884444`, cursor: 'pointer',
                  background: '#2A1010', color: '#F08080',
                  transition: 'filter 0.2s',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                }}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.filter = 'brightness(1.2)' }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.filter = 'brightness(1)' }}
              >
                <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor">
                  <rect width="8" height="8" />
                </svg>
                Stop Generation
              </button>
            )}

            {/* ── Progress ── */}
            {isGenerating && (
              <div style={{ marginTop: 18, animation: 'slideUp 0.3s ease-out' }}>
                {/* Bar */}
                <div style={{ height: 1, background: '#2A2A2A', position: 'relative', overflow: 'hidden', marginBottom: 14 }}>
                  <div style={{
                    position: 'absolute', inset: '0 auto 0 0', width: `${pct}%`,
                    background: `linear-gradient(90deg, #6A5020, ${S.gold})`,
                    transition: 'width 0.9s cubic-bezier(0.4,0,0.2,1)',
                    animation: 'progressGlow 2s ease-in-out infinite',
                  }} />
                </div>

                {/* Pose info row */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 14 }}>
                  <div>
                    <div style={{ fontSize: 7, letterSpacing: '0.25em', color: '#C09848', marginBottom: 5 }}>PROCESSING</div>
                    <div style={{ fontSize: 9, letterSpacing: '0.14em', color: S.goldDim }}>
                      {progress.poseName || '—'}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontFamily: 'var(--font-cormorant)', fontSize: 32, color: '#C09848', fontWeight: 300, lineHeight: 1 }}>
                      {String(progress.current).padStart(2, '0')}
                    </div>
                    <div style={{ fontSize: 7, color: '#C09848', letterSpacing: '0.15em' }}>of 08</div>
                  </div>
                </div>

                {/* Mini progress dots */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: 3 }}>
                  {Array.from({ length: 8 }, (_, i) => {
                    const r = poses[i]
                    const done   = r && !r.error
                    const failed = r?.error
                    const active = progress.currentIndex === i
                    return (
                      <div key={i} style={{
                        height: 2,
                        background: done ? S.green : failed ? S.red : active ? S.gold : '#2C2C2C',
                        transition: 'background 0.5s',
                        boxShadow: active ? `0 0 4px ${S.gold}60` : 'none',
                      }} />
                    )
                  })}
                </div>
              </div>
            )}

            {/* ── Export ── */}
            {completedCount > 0 && !isGenerating && (
              <div style={{ marginTop: 22, paddingTop: 18, borderTop: `1px solid #444444` }}>
                <SectionLabel>Export</SectionLabel>

                <button
                  className="export-btn"
                  onClick={downloadGrid}
                  style={{
                    width: '100%', padding: '11px 0', marginBottom: 8,
                    fontSize: 8, letterSpacing: '0.28em', fontFamily: 'var(--font-ibm-mono)',
                    textTransform: 'uppercase', cursor: 'pointer',
                    background: 'transparent', border: `1px solid #666040`,
                    color: '#D4A040', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                    transition: 'all 0.25s',
                  }}
                >
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                    <path d="M5 1.5v5M2.5 4.5L5 7l2.5-2.5M1 8.5h8" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Download Full Grid
                </button>

                <div style={{ fontSize: 7, color: '#888070', textAlign: 'center', letterSpacing: '0.12em', lineHeight: 1.8 }}>
                  Hover any pose to download individually
                </div>
              </div>
            )}

            {/* ── Stats ── */}
            {appState === 'complete' && (
              <div style={{ marginTop: 14, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <StatBox value={completedCount} label="Generated" color={S.green} />
                <StatBox value={failedCount} label="Failed" color={failedCount > 0 ? S.red : '#706860'} />
              </div>
            )}

            {/* Error summary */}
            {appState === 'complete' && failedCount > 0 && (
              <div style={{
                marginTop: 10, padding: '9px 11px',
                background: '#2A1010', border: `1px solid #884444`,
                fontSize: 8, color: '#F08080', letterSpacing: '0.1em', lineHeight: 1.8,
              }}>
                {failedCount} pose{failedCount > 1 ? 's' : ''} failed.{' '}
                {failedCount === 8
                  ? 'Quota exceeded — enable billing at ai.google.dev or wait for quota reset.'
                  : 'Causes: quota exceeded, rate limit, or content policy.'}
              </div>
            )}
          </div>

          {/* Sidebar footer */}
          <div style={{ borderTop: `1px solid #444444`, padding: '9px 18px', flexShrink: 0, display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 6, letterSpacing: '0.2em', color: '#888070' }}>gemini-3-pro-image-preview</span>
            <span style={{ fontSize: 6, letterSpacing: '0.15em', color: '#666058' }}>v2.0</span>
          </div>
        </aside>

        {/* ════ GRID AREA ════ */}
        <main style={{ flex: 1, overflowY: 'auto', padding: '22px 26px', background: S.bg }}>

          {/* Grid header */}
          <div style={{ marginBottom: 18, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 7, letterSpacing: '0.35em', color: '#A09888', textTransform: 'uppercase' }}>
                Generated Poses
              </span>
              {completedCount > 0 && (
                <div style={{
                  padding: '2px 8px',
                  background: 'rgba(74,138,106,0.07)',
                  border: '1px solid rgba(74,138,106,0.18)',
                  fontSize: 7, letterSpacing: '0.15em', color: '#5AAA7A',
                }}>
                  {completedCount} / 8
                </div>
              )}
            </div>
            {!uploaded && (
              <span style={{ fontSize: 7, color: '#888070', letterSpacing: '0.18em' }}>
                Upload a reference to begin
              </span>
            )}
          </div>

          {/* 4 × 2 Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
            {POSE_SLOTS.map((slot, i) => {
              const result   = poses[i]
              const isCurrent= isGenerating && progress.currentIndex === i
              const isQueued = isGenerating && progress.currentIndex < i && !result
              const isDone   = !!(result && !result.error)
              const isErr    = !!result?.error

              return (
                <div key={slot.id}>
                  {/* Card */}
                  <div
                    className={isDone ? 'pose-hover-wrap' : ''}
                    style={{
                      aspectRatio: '3/4', position: 'relative', overflow: 'hidden',
                      background: S.surface,
                      border: `1px solid ${isCurrent ? '#604828' : isDone ? '#2A2820' : '#222222'}`,
                      transition: 'border-color 0.4s',
                      animation: isCurrent ? 'borderFlicker 2s ease-in-out infinite' : 'none',
                    }}
                  >
                    {isDone ? (
                      <>
                        <img
                          src={`data:${result!.mediaType};base64,${result!.base64}`}
                          alt={result!.name}
                          className="pose-card-img"
                          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                        />
                        {/* Hover DL overlay */}
                        <div
                          className="pose-dl-overlay"
                          style={{
                            position: 'absolute', inset: 0, background: 'rgba(0,0,0,0)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            transition: 'background 0.25s',
                          }}
                        >
                          <button
                            className="pose-dl-btn"
                            onClick={() => downloadSingle(result!)}
                            style={{
                              opacity: 0, transform: 'scale(0.85)',
                              width: 34, height: 34,
                              border: `1px solid rgba(201,168,108,0.45)`,
                              background: 'rgba(7,7,7,0.5)', backdropFilter: 'blur(6px)',
                              cursor: 'pointer', color: S.gold,
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              transition: 'opacity 0.2s, transform 0.2s',
                            }}
                          >
                            <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
                              <path d="M5.5 2v5.5M3 5.5l2.5 2.5 2.5-2.5M1.5 10h8" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </button>
                        </div>
                        {/* Done badge */}
                        <div style={{
                          position: 'absolute', top: 5, right: 5,
                          width: 14, height: 14,
                          background: 'rgba(74,138,106,0.12)',
                          border: '1px solid rgba(74,138,106,0.25)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}>
                          <svg width="6" height="6" viewBox="0 0 6 6" fill="none">
                            <path d="M1 3l1.5 1.5L5 1.5" stroke="#4A8A6A" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </div>
                      </>

                    ) : isErr ? (
                      <div style={{
                        position: 'absolute', inset: 0,
                        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8,
                      }}>
                        <div style={{ width: 26, height: 26, border: `1px solid #884444`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                            <path d="M5 2.5v3M5 7h.01" stroke="#F06060" strokeWidth="1.1" strokeLinecap="round" />
                          </svg>
                        </div>
                        <span style={{ fontSize: 7, color: '#F08080', letterSpacing: '0.2em' }}>
                          {result!.errorMessage?.includes('400') ? 'POLICY'
                            : result!.errorMessage?.includes('429') ? 'RATE LIMIT'
                            : result!.errorMessage?.includes('401') ? 'AUTH FAILED'
                            : 'FAILED'}
                        </span>
                      </div>

                    ) : isCurrent ? (
                      <>
                        <div className="scan-line" />
                        <div style={{
                          position: 'absolute', inset: 0,
                          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14,
                        }}>
                          <div style={{
                            width: 22, height: 22, borderRadius: '50%',
                            border: `1px solid #2A2218`, borderTop: `1px solid ${S.gold}`,
                            animation: 'spinRing 1.5s linear infinite',
                          }} />
                          <span style={{ fontSize: 7, letterSpacing: '0.28em', color: '#C09848', animation: 'textFade 1.8s ease-in-out infinite' }}>
                            GENERATING
                          </span>
                        </div>
                        <div style={{ position: 'absolute', inset: 0, boxShadow: `inset 0 0 24px rgba(201,168,108,0.05)`, pointerEvents: 'none' }} />
                      </>

                    ) : isQueued ? (
                      <>
                        <div className="queued-shimmer" />
                        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <span style={{ fontFamily: 'var(--font-cormorant)', fontSize: 40, color: '#555555', fontWeight: 300 }}>
                            {slot.num}
                          </span>
                        </div>
                      </>

                    ) : (
                      /* Empty slot */
                      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <span style={{ fontFamily: 'var(--font-cormorant)', fontSize: 40, color: '#555555', fontWeight: 300 }}>
                          {slot.num}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Label row */}
                  <div style={{
                    marginTop: 6, display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 1,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                      <span style={{ fontSize: 7, color: '#888070', letterSpacing: '0.08em', fontVariantNumeric: 'tabular-nums' }}>
                        {slot.num}
                      </span>
                      <span style={{
                        fontSize: 8, letterSpacing: '0.18em', textTransform: 'uppercase',
                        color: isDone ? '#C0C0B8' : isCurrent ? '#D4A040' : '#888070',
                        transition: 'color 0.4s',
                      }}>
                        {slot.label}
                      </span>
                    </div>
                    <div style={{
                      width: 4, height: 4, borderRadius: '50%',
                      background: isDone ? '#3A6A50' : isErr ? '#6A2A2A' : isCurrent ? S.gold : '#2A2A2A',
                      boxShadow: isCurrent ? `0 0 5px ${S.gold}60` : 'none',
                      animation: isCurrent ? 'dotPulse 1s ease-in-out infinite' : 'none',
                      transition: 'background 0.4s',
                    }} />
                  </div>
                </div>
              )
            })}
          </div>

          {/* Empty state */}
          {!uploaded && !isGenerating && (
            <div style={{ marginTop: 32, textAlign: 'center', padding: '28px 0' }}>
              <div style={{ fontSize: 7, letterSpacing: '0.4em', color: '#A09888', textTransform: 'uppercase', marginBottom: 8 }}>
                Upload a reference photo to generate 8 editorial poses
              </div>
              <div style={{ fontSize: 7, letterSpacing: '0.18em', color: '#666058', lineHeight: 2 }}>
                Powered by Gemini Nano Banana Pro · High facial consistency · Cinematic lighting
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}

/* ── Sub-components ── */

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      fontSize: 7, letterSpacing: '0.35em', color: '#A09888',
      textTransform: 'uppercase', marginBottom: 10,
      display: 'flex', alignItems: 'center', gap: 8,
    }}>
      <div style={{ flex: 1, height: 1, background: '#444444' }} />
      {children}
      <div style={{ flex: 1, height: 1, background: '#444444' }} />
    </div>
  )
}

function StatBox({ value, label, color }: { value: number; label: string; color: string }) {
  return (
    <div style={{ padding: '10px 12px', background: '#141414', border: '1px solid #2A2A2A' }}>
      <div style={{ fontFamily: 'var(--font-cormorant)', fontSize: 30, color, fontWeight: 300, lineHeight: 1 }}>
        {value}
      </div>
      <div style={{ fontSize: 7, color: '#A0A090', letterSpacing: '0.25em', marginTop: 5, textTransform: 'uppercase' }}>
        {label}
      </div>
    </div>
  )
}

type BracketPos = 'tl' | 'tr' | 'bl' | 'br'

function CornerBracket({ pos, active }: { pos: BracketPos; active: boolean }) {
  const sz = 14
  const c  = active ? '#C9A86C' : '#303030'
  const s: React.CSSProperties = {
    position: 'absolute', width: sz, height: sz,
    top:    pos.startsWith('t') ? 8 : undefined,
    bottom: pos.startsWith('b') ? 8 : undefined,
    left:   pos.endsWith('l')   ? 8 : undefined,
    right:  pos.endsWith('r')   ? 8 : undefined,
    borderTop:    pos.startsWith('t') ? `1px solid ${c}` : 'none',
    borderBottom: pos.startsWith('b') ? `1px solid ${c}` : 'none',
    borderLeft:   pos.endsWith('l')   ? `1px solid ${c}` : 'none',
    borderRight:  pos.endsWith('r')   ? `1px solid ${c}` : 'none',
    transition: 'border-color 0.3s',
  }
  return <div style={s} />
}
