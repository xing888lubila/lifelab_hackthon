import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

type VoiceStatus = 'idle' | 'starting' | 'listening' | 'stopping' | 'denied' | 'unsupported' | 'error'
type RecognitionResult = ArrayLike<{ transcript: string }> & { isFinal: boolean }
type Recognizer = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onstart: (() => void) | null
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionConstructor = new () => Recognizer

function getRecognizer() {
  if (typeof window === 'undefined') return
  const browser = window as Window & {
    SpeechRecognition?: RecognitionConstructor
    webkitSpeechRecognition?: RecognitionConstructor
  }
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition
}

const unsupportedMessage = '当前浏览器不支持语音输入，可以直接打字。'
const errors: Record<string, string> = {
  'not-allowed': '未获得麦克风权限，可以在浏览器中允许访问，或直接打字。',
  'service-not-allowed': '浏览器未允许使用语音识别，可以直接打字。',
  'audio-capture': '没有检测到可用的麦克风，可以检查设备或直接打字。',
  'no-speech': '没有听清，请再说一次或直接打字。',
  'network': '语音识别连接中断，可以重试或直接打字。',
  'language-not-supported': '当前识别服务不支持中文，可以直接打字。',
}

/** Delivers one editable draft per dictation when it ends. Cancel discards the dictation. */
export function useMiniVoice(onTranscript: (text: string) => void) {
  const supported = Boolean(getRecognizer())
  const [status, setStatus] = useState<VoiceStatus>(supported ? 'idle' : 'unsupported')
  const [error, setError] = useState<string | null>(supported ? null : unsupportedMessage)
  const [finalTranscript, setFinal] = useState('')
  const [interimTranscript, setInterim] = useState('')
  const session = useRef<{ stop(): void; discard(): void; commit(): void } | null>(null)
  const deliver = useRef(onTranscript)
  useLayoutEffect(() => { deliver.current = onTranscript }, [onTranscript])
  useEffect(() => () => session.current?.discard(), [])

  const start = useCallback(() => {
    const Recognition = getRecognizer()
    if (session.current || !Recognition) return
    let recognizer: Recognizer
    const report = (code: string) => {
      setStatus(code === 'not-allowed' || code === 'service-not-allowed' ? 'denied' : 'error')
      setError(errors[code] ?? '语音识别暂时不可用，可以重试或直接打字。')
    }
    const startError = (cause: unknown) => {
      const denied = cause instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(cause.name)
      report(denied ? 'not-allowed' : 'unavailable')
    }
    setFinal('')
    setInterim('')
    setError(null)
    try {
      recognizer = new Recognition()
    } catch (cause) {
      startError(cause)
      return
    }
    recognizer.lang = 'zh-CN'
    recognizer.continuous = true
    recognizer.interimResults = true
    let finalText = ''
    let interimText = ''
    let stopping = false
    let timer: number | undefined

    const detach = () => {
      window.clearTimeout(timer)
      recognizer.onstart = recognizer.onresult = recognizer.onerror = recognizer.onend = null
      session.current = null
    }
    const discard = () => {
      detach()
      try { recognizer.abort() } catch { /* The browser may have already ended capture. */ }
    }
    const finish = (code?: string) => {
      if (session.current !== currentSession) return
      discard()
      const text = (finalText + interimText).trim()
      setFinal(text)
      setInterim('')
      if (code || !text) report(code ?? 'no-speech')
      else setStatus('idle')
      if (text) deliver.current(text)
    }
    const currentSession = {
      discard,
      commit() {
        if (finalText || interimText) finish()
        else { discard(); setStatus('idle') }
      },
      stop() {
        if (stopping) return
        stopping = true
        setStatus('stopping')
        // Keep accepting final results while the recognizer flushes. Some engines omit end.
        timer = window.setTimeout(() => finish(), 3000)
        try { recognizer.stop() } catch { finish() }
      },
    }
    session.current = currentSession
    recognizer.onstart = () => {
      if (session.current === currentSession && !stopping) setStatus('listening')
    }
    recognizer.onresult = ({ results }) => {
      if (session.current !== currentSession) return
      finalText = ''
      interimText = ''
      for (const result of Array.from(results)) {
        const text = result[0]?.transcript ?? ''
        if (result.isFinal) finalText += text
        else interimText += text
      }
      setFinal(finalText)
      setInterim(interimText)
    }
    recognizer.onerror = ({ error: code }) => finish(code)
    recognizer.onend = () => finish()
    setStatus('starting')
    try { recognizer.start() } catch (cause) {
      discard()
      startError(cause)
    }
  }, [])

  const commit = useCallback(() => session.current?.commit(), [])
  const stop = useCallback(() => session.current?.stop(), [])
  const cancel = useCallback(() => {
    session.current?.discard()
    setFinal('')
    setInterim('')
    setStatus(supported ? 'idle' : 'unsupported')
    setError(supported ? null : unsupportedMessage)
  }, [supported])

  return {
    supported, status, error, isListening: status === 'starting' || status === 'listening' || status === 'stopping',
    transcript: finalTranscript + interimTranscript, interimTranscript, finalTranscript, start, stop, commit, cancel,
  }
}
