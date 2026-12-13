import { t } from './messages'
import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Mic, Square, Volume2 } from 'lucide-react'
import { api, useRepo } from '../data/client'
import type { Lang, Source } from '../data/contracts'
import { errorText, reduced } from '../utils/browser'
import { Banner, Provenance, QueryState, Ring, Spinner } from './base'

const seconds = 25,
  maxBytes = 2 * 1024 * 1024
const accepted = (provider?: string) => {
  try {
    return !!provider && sessionStorage.getItem('pm-consent') === provider
  } catch {
    return false
  }
}
export default function Voice({
  onText,
  type,
}: {
  onText: (text: string, lang: Lang, source: Source, confidence?: number, review_token?: string) => void
  type: () => void
}) {
  const q = useRepo('speech'),
    provider = q.source === 'Live' && !q.data?.configured ? undefined : q.data?.provider
  const [consent, set] = useState(() => accepted(provider)),
    [stage, stageTo] = useState('Idle'),
    [elapsed, tick] = useState(0),
    [bytes, meter] = useState(0),
    [error, show] = useState('')
  const recorder = useRef<MediaRecorder | null>(null),
    stream = useRef<MediaStream | null>(null),
    timer = useRef(0),
    down = useRef(0),
    ra = useRef(0),
    audio = useRef<AudioContext | null>(null),
    alive = useRef(true),
    canvas = useRef<HTMLCanvasElement>(null),
    cancel = useRef(false)
  const recording = stage === 'Recording',
    idle = stage === 'Idle',
    processing = !idle && !recording
  const cleanup = () => {
    clearInterval(timer.current)
    cancelAnimationFrame(ra.current)
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    if (audio.current) {
      void audio.current.close()
      audio.current = null
    }
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      cancel.current = true
      cleanup()
    }
  }, [])
  useEffect(() => {
    set(accepted(provider))
  }, [provider])
  const stop = () => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }
  function draw(mic: MediaStream) {
    if (!window.AudioContext || reduced()) return
    const context = new AudioContext()
    audio.current = context
    const analyser = context.createAnalyser()
    analyser.fftSize = 128
    context.createMediaStreamSource(mic).connect(analyser)
    const levels = new Uint8Array(analyser.frequencyBinCount)
    function frame() {
      const ctx = canvas.current?.getContext('2d')
      if (!ctx) return
      analyser.getByteFrequencyData(levels)
      ctx.clearRect(0, 0, 260, 36)
      ctx.fillStyle = '#4374fc'
      for (let i = 0; i < 52; i++) {
        const h = 3 + (levels[Math.abs(26 - i)] / 255) * 32
        ctx.fillRect(5 * i, 18 - h / 2, 3, h)
      }
      ra.current = requestAnimationFrame(frame)
    }
    frame()
  }
  async function start() {
    if (!idle || !consent || !provider) return
    show('')
    tick(0)
    meter(0)
    cancel.current = false
    stageTo('Requesting permission')
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw Error('Recording is not supported in this browser. Use typed input.')
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(
        (c) => MediaRecorder.isTypeSupported(c),
      )
      if (!mimeType) throw Error('Unsupported codec. Use typed input.')
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!alive.current) {
        mic.getTracks().forEach((t) => t.stop())
        return
      }
      stream.current = mic
      const rec = new MediaRecorder(mic, { mimeType, audioBitsPerSecond: 64000 })
      recorder.current = rec
      let total = 0
      const parts: Blob[] = []
      rec.ondataavailable = (e) => {
        parts.push(e.data)
        total += e.data.size
        meter(total)
        if (total >= maxBytes) stop()
      }
      rec.onerror = () => {
        show('Recording failed. Try again or type your address.')
        cancel.current = true
        stop()
        cleanup()
        stageTo('Idle')
      }
      rec.onstop = async () => {
        cleanup()
        if (!alive.current || cancel.current) return
        try {
          if (total > maxBytes) throw Error('Audio is too large. Record under 2 MB.')
          stageTo('Uploading')
          await new Promise((done) => setTimeout(done, 120))
          stageTo('Transcribing')
          const res = await api.transcribe(new Blob(parts, { type: mimeType }), q.source)
          if (alive.current)
            onText(res.text, res.lang, q.source, res.confidence ?? undefined, res.review_token)
        } catch (e) {
          show(errorText(e))
          stageTo('Idle')
        }
      }
      rec.start(200)
      stageTo('Recording')
      draw(mic)
      const time = Date.now()
      timer.current = window.setInterval(() => {
        const s = (Date.now() - time) / 1000
        tick(Math.min(s, seconds))
        if (s >= seconds - 0.3) stop()
      }, 80)
    } catch (e) {
      cleanup()
      show(
        e instanceof DOMException
          ? 'Microphone unavailable or permission denied. Check permissions or use typed input.'
          : errorText(e),
      )
      stageTo('Idle')
    }
  }
  return (
    <div className="voice">
      <QueryState query={q} />
      {q.source === 'Live' && !provider && (
        <Banner kind="warn">
          STT provider not configured. <button onClick={type}>{t('Use typed input')}</button>
        </Banner>
      )}
      {provider && (
        <Banner>
          <span>
            {t('Audio is sent to')} {provider} {t('to produce a transcript. Prefer not to?')}{' '}
          </span>
          <button onClick={type}>{t('Use typed input.')}</button>
          {q.source === 'Demo data' && (
            <small className="block mt-1">{t('Demo uses a sample transcript. No audio is uploaded.')}</small>
          )}
        </Banner>
      )}
      <label className="check">
        <input
          type="checkbox"
          disabled={!idle || !provider}
          checked={consent}
          onChange={(e) => {
            set(e.target.checked)
            try {
              sessionStorage.setItem('pm-consent', e.target.checked ? provider! : '')
            } catch {
              /* In-memory consent. */
            }
          }}
        />
        {t('I consent to audio transcription this session.')}
      </label>
      <div className={'voice-center ' + (recording ? 'recording' : '')}>
        <Ring size={112} progress={1 - elapsed / seconds}>
          <button
            className="mic-btn"
            disabled={!consent || processing || !provider}
            aria-label={recording ? 'Stop recording' : 'Start recording'}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              down.current = performance.now()
              e.currentTarget.setPointerCapture(e.pointerId)
              if (idle) void start()
              else if (recording) stop()
            }}
            onPointerUp={() => {
              if (performance.now() - down.current > 400) stop()
            }}
            onPointerCancel={stop}
            onClick={(e) => {
              if (!e.detail) {
                if (idle) void start()
                else stop()
              }
            }}
          >
            {processing ? <Spinner /> : recording ? <Square size={28} fill="white" /> : <Mic size={36} />}
          </button>
        </Ring>
        <canvas aria-hidden width={260} height={36} className={!recording ? 'hidden' : ''} ref={canvas} />
        <strong role="status">{t(idle ? 'Tap or hold to record' : stage)}</strong>
        <small className="row">
          <Volume2 size={14} />
          <span role="timer" aria-label={t('Recording time remaining')}>
            {Math.ceil(seconds - elapsed)} s
          </span>{' '}
          · {(bytes / 1048576).toFixed(2)} {t('/ 2 MB')} <Provenance source={q.source} />
        </small>
      </div>
      {error && (
        <Banner icon={AlertCircle} kind="warn">
          {error}
        </Banner>
      )}
    </div>
  )
}
